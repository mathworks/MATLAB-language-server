// Copyright 2022 - 2025 The MathWorks, Inc.

import { DefinitionParams, DocumentSymbol, Location, Range, ReferenceParams, SymbolInformation, SymbolKind, TextDocuments } from 'vscode-languageserver'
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
import { areRangesEqual } from '../../utils/RangeUtils'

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
            const references = SymbolSearchService.findReferences(uri, params.position, this.fileInfoIndex, documentManager, requestType)
            if (!((params as ReferenceParams).context?.includeDeclaration ?? true)) {
                const { definitions } = SymbolSearchService.findReferencesAndDefinitions(
                    uri, params.position, this.fileInfoIndex, documentManager, requestType
                )
                return references.filter(reference => !definitions.some(definition =>
                    reference.uri === definition.uri && areRangesEqual(reference.range, definition.range)
                ))
            }
            return references
        }
    }

    /**
     *
     * @param uri The URI of the document
     * @param documentManager The text document manager
     * @param requestType The type of request
     * @param hierarchicalDocumentSymbolSupport Whether the client supports hierarchical document symbols
     * @returns Array of symbols found in the document
     */
    handleDocumentSymbol (uri: DocumentUri, documentManager: TextDocuments<TextDocument>, requestType: RequestType): Promise<SymbolInformation[]>
    handleDocumentSymbol (
        uri: DocumentUri, documentManager: TextDocuments<TextDocument>, requestType: RequestType,
        hierarchicalDocumentSymbolSupport: boolean
    ): Promise<SymbolInformation[] | DocumentSymbol[]>
    async handleDocumentSymbol (
        uri: DocumentUri, documentManager: TextDocuments<TextDocument>, requestType: RequestType,
        hierarchicalDocumentSymbolSupport = false
    ): Promise<SymbolInformation[] | DocumentSymbol[]> {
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

        this._sendSectionRangesForHighlighting(codeInfo, uri)

        if (hierarchicalDocumentSymbolSupport) {
            return this._createHierarchicalDocumentSymbols(codeInfo)
        }

        // Result symbols in document
        const result: SymbolInformation[] = []

        /**
         * Push symbol info to result set
         */
        function pushSymbol (name: string, kind: SymbolKind, symbolRange: Range): void {
            result.push(SymbolInformation.create(name, kind, symbolRange, uri))
        }

        const classdef: MatlabClassdefInfo | undefined = codeInfo.globalScopeInfo.classScope?.classdefInfo
        if (classdef != null) {
            pushSymbol(classdef.declarationNameId.name, SymbolKind.Class, classdef.range)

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
            functionScopeInfo.range
        ))

        codeInfo.sections.forEach(sectionInfo => {
            if (sectionInfo.isExplicit) {
                pushSymbol(sectionInfo.name, SymbolKind.Module, sectionInfo.range)
            }
        })

        return result
    }

    private _createHierarchicalDocumentSymbols (codeInfo: MatlabCodeInfo): DocumentSymbol[] {
        const result: DocumentSymbol[] = []

        const classdef: MatlabClassdefInfo | undefined = codeInfo.globalScopeInfo.classScope?.classdefInfo
        if (classdef != null) {
            const children: DocumentSymbol[] = []
            const classInfo = classdef.classInfo

            classInfo.enumerations.forEach(enumInfo => children.push(
                DocumentSymbol.create(enumInfo.name, undefined, SymbolKind.EnumMember, enumInfo.range, enumInfo.range)
            ))
            classInfo.properties.forEach(propInfo => children.push(
                DocumentSymbol.create(propInfo.name, undefined, SymbolKind.Property, propInfo.range, propInfo.range)
            ))
            classdef.methodsBlocks.forEach(blockInfo => children.push(
                DocumentSymbol.create(blockInfo.name, undefined, SymbolKind.Method, blockInfo.range, blockInfo.range)
            ))
            classdef.enumerationsBlocks.forEach(blockInfo => children.push(
                DocumentSymbol.create(blockInfo.name, undefined, SymbolKind.EnumMember, blockInfo.range, blockInfo.range)
            ))
            classdef.propertiesBlocks.forEach(blockInfo => children.push(
                DocumentSymbol.create(blockInfo.name, undefined, SymbolKind.Property, blockInfo.range, blockInfo.range)
            ))
            classInfo.functionScopes.forEach(functionInfo => {
                const functionScopeInfo = functionInfo.functionScopeInfo
                if (functionScopeInfo != null && functionScopeInfo.parentScope === classdef) {
                    children.push(this._createFunctionDocumentSymbol(functionScopeInfo))
                }
            })

            result.push(DocumentSymbol.create(
                classdef.declarationNameId.name, undefined, SymbolKind.Class,
                classdef.range, classdef.declarationNameId.range, children
            ))
        }

        codeInfo.globalScopeInfo.functionScopes.forEach(functionInfo => {
            if (functionInfo.functionScopeInfo != null) {
                result.push(this._createFunctionDocumentSymbol(functionInfo.functionScopeInfo))
            }
        })

        codeInfo.sections.forEach(sectionInfo => {
            if (sectionInfo.isExplicit) {
                result.push(DocumentSymbol.create(
                    sectionInfo.name, undefined, SymbolKind.Module, sectionInfo.range, sectionInfo.range
                ))
            }
        })

        return result
    }

    private _createFunctionDocumentSymbol (functionScopeInfo: MatlabFunctionScopeInfo): DocumentSymbol {
        const children: DocumentSymbol[] = []
        functionScopeInfo.functionScopes.forEach(functionInfo => {
            if (functionInfo.functionScopeInfo != null) {
                children.push(this._createFunctionDocumentSymbol(functionInfo.functionScopeInfo))
            }
        })

        return DocumentSymbol.create(
            functionScopeInfo.declarationNameId.name, undefined,
            functionScopeInfo.functionInfo.isMethod ? SymbolKind.Method : SymbolKind.Function,
            functionScopeInfo.range, functionScopeInfo.declarationNameId.range, children
        )
    }

    private _getAllFunctionScopesInFile (codeInfo: MatlabCodeInfo): MatlabFunctionScopeInfo[] {
        const functionScopes: MatlabFunctionScopeInfo[] = []
        this._getAllFunctionScopesInFileAcc(codeInfo.globalScopeInfo, functionScopes)
        return functionScopes
    }

    private _getAllFunctionScopesInFileAcc (scope: FunctionContainer, functionScopes: MatlabFunctionScopeInfo[]): void {
        if (scope instanceof MatlabGlobalScopeInfo && scope.classScope != null) {
            this._getAllFunctionScopesInFileAcc(scope.classScope, functionScopes)
        }

        for (const functionInfo of scope.functionScopes.values()) {
            const functionScopeInfo = functionInfo.functionScopeInfo
            if (
                functionScopeInfo != null &&
                (!(scope instanceof MatlabClassInfo) || functionScopeInfo.parentScope instanceof MatlabClassdefInfo)
            ) {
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
