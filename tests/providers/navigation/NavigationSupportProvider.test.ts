// Copyright 2026 The MathWorks, Inc.

import assert from 'assert'
import sinon from 'sinon'

import { DocumentSymbol, Range, SymbolInformation, SymbolKind, TextDocuments } from 'vscode-languageserver'
import { TextDocument } from 'vscode-languageserver-textdocument'

import NavigationSupportProvider from '../../../src/providers/navigation/NavigationSupportProvider'
import FileInfoIndex, { CodeInfo } from '../../../src/indexing/FileInfoIndex'
import MatlabLifecycleManager from '../../../src/lifecycle/MatlabLifecycleManager'
import Indexer from '../../../src/indexing/Indexer'
import DocumentIndexer from '../../../src/indexing/DocumentIndexer'
import PathResolver from '../../../src/providers/navigation/PathResolver'
import ClientCapabilitiesManager from '../../../src/lifecycle/ClientCapabilitiesManager'
import { RequestType } from '../../../src/indexing/SymbolSearchService'
import ClientConnection from '../../../src/ClientConnection'
import getMockConnection from '../../mocks/Connection.mock'

type RangeArray = [number, number, number, number]

function rawFunction (name: string, nameRange: RangeArray, range: RangeArray, nestedScopes: unknown[] = []): unknown {
    return {
        declarationNameId: { name, range: nameRange },
        range,
        isPublic: true,
        isPrototype: false,
        isConstructor: false,
        isStaticMethod: false,
        inputArgs: [],
        outputArgs: [],
        argumentsBlocks: [],
        variableDefinitions: [],
        variableReferences: [],
        functionOrUnboundReferences: [],
        globals: [],
        nestedScopes
    }
}

/*
 * Raw code data for the following script:
 *
 * 0: %% Setup
 * 1: x = 1;
 * 2: %% Helpers
 * 3: function outer()
 * 4:     function inner()
 * 5:     end
 * 6: end
 */
const SCRIPT_RAW_CODE_DATA = {
    package: '',
    hasClassInfo: false,
    sections: [
        { name: 'Setup', range: [0, 0, 2, 0], isExplicit: true },
        { name: 'Helpers', range: [2, 0, 6, 3], isExplicit: true }
    ],
    classReferences: [],
    conditionalBlocks: [],
    globalScope: {
        variableDefinitions: [],
        variableReferences: [],
        functionOrUnboundReferences: [],
        globals: [],
        functionScopes: [
            rawFunction('outer', [3, 9, 3, 14], [3, 0, 6, 3], [
                rawFunction('inner', [4, 13, 4, 18], [4, 4, 5, 7])
            ])
        ]
    }
} as unknown as CodeInfo

describe('NavigationSupportProvider', () => {
    const SCRIPT_URI = 'file:///script.m'
    const CLASS_URI = 'file:///C_1.m'

    let fileInfoIndex: FileInfoIndex
    let documentManager: TextDocuments<TextDocument>
    let navigationSupportProvider: NavigationSupportProvider

    before(() => {
        ClientConnection._setConnection(getMockConnection())
    })

    after(() => {
        ClientConnection._clearConnection()
    })

    beforeEach(() => {
        const matlabLifecycleManager = new MatlabLifecycleManager()
        fileInfoIndex = new FileInfoIndex()
        const indexer = new Indexer(matlabLifecycleManager, {} as any, fileInfoIndex)
        const documentIndexer = new DocumentIndexer(indexer, fileInfoIndex)

        sinon.stub(matlabLifecycleManager, 'isMatlabConnected').returns(true)
        sinon.stub(matlabLifecycleManager, 'getMatlabConnection').resolves({} as any)
        sinon.stub(documentIndexer, 'ensureDocumentIndexIsUpdated').resolves()

        documentManager = new TextDocuments(TextDocument)
        sinon.stub(documentManager, 'get').callsFake(uri => TextDocument.create(uri, 'matlab', 1, ''))

        fileInfoIndex.parseAndStoreCodeInfo(SCRIPT_URI, SCRIPT_RAW_CODE_DATA)
        fileInfoIndex.parseAndStoreCodeInfo(
            CLASS_URI,
            require('../../indexing/rawCodeDataResourceFiles/improvedCodeAnalysisSpecCases/classCases/C_1.json')
        )

        navigationSupportProvider = new NavigationSupportProvider(
            matlabLifecycleManager, fileInfoIndex, indexer, documentIndexer, {} as PathResolver
        )
    })

    afterEach(() => {
        sinon.restore()
        ClientCapabilitiesManager.initialize(null as any)
    })

    describe('#handleDocumentSymbol', () => {
        describe('with hierarchical document symbol support', () => {
            beforeEach(() => {
                ClientCapabilitiesManager.initialize({
                    textDocument: { documentSymbol: { hierarchicalDocumentSymbolSupport: true } }
                })
            })

            it('nests class members under the classdef and uses name ranges as selection ranges', async () => {
                const result = await navigationSupportProvider.handleDocumentSymbol(CLASS_URI, documentManager, RequestType.DocumentSymbol)

                const expected: DocumentSymbol[] = [
                    {
                        name: 'C_1',
                        kind: SymbolKind.Class,
                        range: Range.create(0, 0, 14, 3),
                        selectionRange: Range.create(0, 9, 0, 12),
                        children: [
                            {
                                name: 'properties (Constant)',
                                kind: SymbolKind.Property,
                                range: Range.create(1, 4, 3, 7),
                                selectionRange: Range.create(1, 4, 3, 7),
                                children: [{
                                    name: 'ConstantProperty',
                                    kind: SymbolKind.Property,
                                    range: Range.create(2, 8, 2, 24),
                                    selectionRange: Range.create(2, 8, 2, 24)
                                }]
                            },
                            {
                                name: 'methods',
                                kind: SymbolKind.Method,
                                range: Range.create(5, 4, 8, 7),
                                selectionRange: Range.create(5, 4, 8, 7),
                                children: [{
                                    name: 'C_1',
                                    kind: SymbolKind.Method,
                                    range: Range.create(6, 8, 7, 11),
                                    selectionRange: Range.create(6, 23, 6, 26)
                                }]
                            },
                            {
                                name: 'methods (Static)',
                                kind: SymbolKind.Method,
                                range: Range.create(10, 4, 13, 7),
                                selectionRange: Range.create(10, 4, 13, 7),
                                children: [{
                                    name: 'staticMethod',
                                    kind: SymbolKind.Method,
                                    range: Range.create(11, 8, 12, 11),
                                    selectionRange: Range.create(11, 17, 11, 29)
                                }]
                            }
                        ]
                    },
                    {
                        name: 'local',
                        kind: SymbolKind.Function,
                        range: Range.create(16, 0, 20, 3),
                        selectionRange: Range.create(16, 9, 16, 14)
                    }
                ]

                assert.deepStrictEqual(result, expected)
            })

            it('nests functions within explicit sections and nested functions within their parent', async () => {
                const result = await navigationSupportProvider.handleDocumentSymbol(SCRIPT_URI, documentManager, RequestType.DocumentSymbol)

                const expected: DocumentSymbol[] = [
                    {
                        name: 'Setup',
                        kind: SymbolKind.Module,
                        range: Range.create(0, 0, 2, 0),
                        selectionRange: Range.create(0, 0, 2, 0)
                    },
                    {
                        name: 'Helpers',
                        kind: SymbolKind.Module,
                        range: Range.create(2, 0, 6, 3),
                        selectionRange: Range.create(2, 0, 6, 3),
                        children: [{
                            name: 'outer',
                            kind: SymbolKind.Function,
                            range: Range.create(3, 0, 6, 3),
                            selectionRange: Range.create(3, 9, 3, 14),
                            children: [{
                                name: 'inner',
                                kind: SymbolKind.Function,
                                range: Range.create(4, 4, 5, 7),
                                selectionRange: Range.create(4, 13, 4, 18)
                            }]
                        }]
                    }
                ]

                assert.deepStrictEqual(result, expected)
            })
        })

        describe('without hierarchical document symbol support', () => {
            beforeEach(() => {
                ClientCapabilitiesManager.initialize({ textDocument: { documentSymbol: {} } })
            })

            it('returns flat symbol information', async () => {
                const result = await navigationSupportProvider.handleDocumentSymbol(SCRIPT_URI, documentManager, RequestType.DocumentSymbol)

                const expected: SymbolInformation[] = [
                    SymbolInformation.create('outer', SymbolKind.Function, Range.create(3, 0, 6, 3), SCRIPT_URI),
                    SymbolInformation.create('inner', SymbolKind.Function, Range.create(4, 4, 5, 7), SCRIPT_URI),
                    SymbolInformation.create('Setup', SymbolKind.Module, Range.create(0, 0, 2, 0), SCRIPT_URI),
                    SymbolInformation.create('Helpers', SymbolKind.Module, Range.create(2, 0, 6, 3), SCRIPT_URI)
                ]

                assert.deepStrictEqual(result, expected)
            })
        })
    })
})
