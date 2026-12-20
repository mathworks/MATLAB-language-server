// Copyright 2022 - 2026 The MathWorks, Inc.

import { DefinitionParams, DocumentSymbol, DocumentSymbolParams, Location, Range, ReferenceParams, SymbolInformation, SymbolKind, TextDocuments } from 'vscode-languageserver'
import { TextDocument } from 'vscode-languageserver-textdocument'
import FileInfoIndex, {
    FunctionContainer, MatlabClassdefInfo, MatlabClassInfo, MatlabCodeInfo, MatlabFunctionScopeInfo,
    MatlabGlobalScopeInfo
} from '../../indexing/FileInfoIndex'
import { MatlabConnection } from '../../lifecycle/MatlabCommunicationManager'
import LifecycleNotificationHelper from '../../lifecycle/LifecycleNotificationHelper'
import { ActionErrorConditions } from '../../logging/TelemetryUtils'
import { RequestType, reportTelemetry } from '../../indexing/SymbolSearchService'
import MatlabLifecycleManager from '../../lifecycle/MatlabLifecycleManager'
import Indexer from '../../indexing/Indexer'
import DocumentIndexer from '../../indexing/DocumentIndexer'
import PathResolver from './PathResolver'
import NotificationService, { Notification } from '../../notifications/NotificationService'
import * as SymbolSearchService from '../../indexing/SymbolSearchService'
import { DocumentUri } from 'vscode-languageserver-types'
import ClientCapabilitiesManager from '../../lifecycle/ClientCapabilitiesManager'
import { rangeContains } from '../../utils/RangeUtils'
import { isPositionLessThan } from '../../utils/PositionUtils'

interface DocumentSymbolEntry {
    name: string
    kind: SymbolKind
    range: Range
    selectionRange: Range
}

class NavigationSupportProvider {
    constructor (
        protected matlabLifecycleManager: MatlabLifecycleManager,
        protected fileInfoIndex: FileInfoIndex,
        protected indexer: Indexer,
        protected documentIndexer: DocumentIndexer,
        protected pathResolver: PathResolver
    ) {}

    /**
     * Handles requests for definitions or references.
     *
     * @param params Parameters for the definition or references request
     * @param documentManager The text document manager
     * @param requestType The type of request (definition or references)
     * @returns An array of locations
     */
    async handleDefOrRefRequest (params: DefinitionParams | ReferenceParams, documentManager: TextDocuments<TextDocument>, requestType: RequestType): Promise<Location[]> {
        const matlabConnection = await this.matlabLifecycleManager.getMatlabConnection(true)
        if (matlabConnection == null) {
            LifecycleNotificationHelper.notifyMatlabRequirement()
            reportTelemetry(requestType, ActionErrorConditions.MatlabUnavailable)
            return []
        }

        const uri = params.textDocument.uri
        const textDocument = documentManager.get(uri)

        if (textDocument == null) {
            reportTelemetry(requestType, 'No document')
            return []
        }

        await this.documentIndexer.ensureDocumentIndexIsUpdated(textDocument)

        if (requestType === RequestType.Definition) {
            return await SymbolSearchService.findDefinitions(
                uri, params.position, this.fileInfoIndex, documentManager, this.pathResolver, this.indexer, requestType
            )
        } else {
            return SymbolSearchService.findReferences(uri, params.position, this.fileInfoIndex, documentManager, requestType)
        }
    }

    /**
     *
     * @param params Parameters for the document symbol request
     * @param documentManager The text document manager
     * @param requestType The type of request
     * @returns Array of symbols found in the document. If the client supports hierarchical
     *     document symbols, these are nested DocumentSymbols whose selectionRange is the
     *     symbol's name. Otherwise, these are flat SymbolInformation objects.
     */
    async handleDocumentSymbol (uri: DocumentUri, documentManager: TextDocuments<TextDocument>, requestType: RequestType): Promise<SymbolInformation[] | DocumentSymbol[]> {
        // Get or wait for the MATLAB connection to handle files opened before MATLAB is ready.
        // We do not want to trigger MATLAB to launch due to the frequency of this callback.
        // However, simply returning [] in this case could cause a delay between MATLAB started
        // and the symbols being identified.
        // eslint-disable-next-line no-async-promise-executor
        const matlabConnection = await new Promise<MatlabConnection | null>(async resolve => {
            if (this.matlabLifecycleManager.isMatlabConnected()) {
                resolve(await this.matlabLifecycleManager.getMatlabConnection())
            } else {
                // MATLAB is not already connected, so wait until it has connected to
                // resolve the connection.
                this.matlabLifecycleManager.eventEmitter.once('connected', async () => {
                    resolve(await this.matlabLifecycleManager.getMatlabConnection())
                })
            }
        })

        if (matlabConnection == null) {
            reportTelemetry(requestType, ActionErrorConditions.MatlabUnavailable)
            return []
        }

        const textDocument = documentManager.get(uri)

        if (textDocument == null) {
            reportTelemetry(requestType, 'No document')
            return []
        }

        await this.documentIndexer.ensureDocumentIndexIsUpdated(textDocument)

        const codeInfo = this.fileInfoIndex.codeInfoCache.get(uri)
        if (codeInfo == null) {
            reportTelemetry(requestType, 'No code data')
            return []
        }

        // Symbols found in document
        const entries: DocumentSymbolEntry[] = []

        /**
         * Push symbol info to entry set
         */
        function pushSymbol (name: string, kind: SymbolKind, symbolRange: Range, nameRange?: Range): void {
            // The selection range must be contained within the full range
            const selectionRange = nameRange != null && rangeContains(symbolRange, nameRange) ? nameRange : symbolRange
            entries.push({ name, kind, range: symbolRange, selectionRange })
        }

        const classdef: MatlabClassdefInfo | undefined = codeInfo.globalScopeInfo.classScope?.classdefInfo
        if (classdef) {
            pushSymbol(classdef.declarationNameId.name, SymbolKind.Class, classdef.range, classdef.declarationNameId.range)

            const classInfo = classdef.classInfo

            classInfo.enumerations.forEach(enumInfo => pushSymbol(enumInfo.name, SymbolKind.EnumMember, enumInfo.range))
            classInfo.properties.forEach(propInfo => pushSymbol(propInfo.name, SymbolKind.Property, propInfo.range))
            classdef.methodsBlocks.forEach(blockInfo => pushSymbol(blockInfo.name, SymbolKind.Method, blockInfo.range))
            classdef.enumerationsBlocks.forEach(blockInfo => pushSymbol(blockInfo.name, SymbolKind.EnumMember, blockInfo.range))
            classdef.propertiesBlocks.forEach(blockInfo => pushSymbol(blockInfo.name, SymbolKind.Property, blockInfo.range))
        }

        this._getAllFunctionScopesInFile(codeInfo).forEach(functionScopeInfo => pushSymbol(
            functionScopeInfo.declarationNameId.name,
            functionScopeInfo.functionInfo.isMethod ? SymbolKind.Method : SymbolKind.Function,
            functionScopeInfo.range,
            functionScopeInfo.declarationNameId.range
        ))

        codeInfo.sections.forEach(sectionInfo => {
            if (sectionInfo.isExplicit) {
                pushSymbol(sectionInfo.name, SymbolKind.Module, sectionInfo.range)
            }
        })

        this._sendSectionRangesForHighlighting(codeInfo, uri)

        if (ClientCapabilitiesManager.hasHierarchicalDocumentSymbolSupport()) {
            return this._buildDocumentSymbolTree(entries)
        }

        return entries.map(entry => SymbolInformation.create(entry.name, entry.kind, entry.range, uri))
    }

    /**
     * Nests symbols based on range containment: each symbol becomes a child of the
     * innermost preceding symbol whose range contains it. This mirrors how clients
     * (e.g. VS Code) arrange flat SymbolInformation results into an outline.
     *
     * @param entries The symbols found in the document
     * @returns The top-level document symbols, with nested children
     */
    private _buildDocumentSymbolTree (entries: DocumentSymbolEntry[]): DocumentSymbol[] {
        // Sort by start position, with enclosing (longer) ranges first. Ties keep their original order.
        const sortedEntries = entries
            .map((entry, index) => ({ entry, index }))
            .sort((a, b) => {
                const rangeA = a.entry.range
                const rangeB = b.entry.range
                if (isPositionLessThan(rangeA.start, rangeB.start)) return -1
                if (isPositionLessThan(rangeB.start, rangeA.start)) return 1
                if (isPositionLessThan(rangeB.end, rangeA.end)) return -1
                if (isPositionLessThan(rangeA.end, rangeB.end)) return 1
                return a.index - b.index
            })
            .map(({ entry }) => entry)

        const roots: DocumentSymbol[] = []
        const parentStack: DocumentSymbol[] = []

        for (const entry of sortedEntries) {
            const symbol: DocumentSymbol = {
                name: entry.name,
                kind: entry.kind,
                range: entry.range,
                selectionRange: entry.selectionRange
            }

            while (parentStack.length > 0 && !rangeContains(parentStack[parentStack.length - 1].range, entry.range)) {
                parentStack.pop()
            }

            const parent = parentStack[parentStack.length - 1]
            if (parent != null) {
                parent.children = parent.children ?? []
                parent.children.push(symbol)
            } else {
                roots.push(symbol)
            }

            parentStack.push(symbol)
        }

        return roots
    }

    private _getAllFunctionScopesInFile (codeInfo: MatlabCodeInfo): MatlabFunctionScopeInfo[] {
        const functionScopes: MatlabFunctionScopeInfo[] = []
        this._getAllFunctionScopesInFileAcc(codeInfo.globalScopeInfo, functionScopes)
        return functionScopes
    }

    private _getAllFunctionScopesInFileAcc (scope: FunctionContainer, functionScopes: MatlabFunctionScopeInfo[]): void {
        if (scope instanceof MatlabGlobalScopeInfo && scope.classScope) {
            this._getAllFunctionScopesInFileAcc(scope.classScope, functionScopes)
        }

        for (const functionInfo of scope.functionScopes.values()) {
            const functionScopeInfo = functionInfo.functionScopeInfo
            if (functionScopeInfo && (!(scope instanceof MatlabClassInfo)
                                      || functionScopeInfo.parentScope instanceof MatlabClassdefInfo))
            {
                functionScopes.push(functionScopeInfo)
                this._getAllFunctionScopesInFileAcc(functionScopeInfo, functionScopes)
            }
        }
    }

    private _sendSectionRangesForHighlighting (codeInfo: MatlabCodeInfo, uri: string): void {
        const sectionRanges = codeInfo.sections.map(sectionData => (
            { range: sectionData.range, isExplicit: sectionData.isExplicit }
        ))
        NotificationService.sendNotification(Notification.MatlabSections, { uri, sectionRanges })
    }
}

export default NavigationSupportProvider
