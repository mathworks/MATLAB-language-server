// Copyright 2026 The MathWorks, Inc.

import assert from 'assert'
import sinon from 'sinon'
import {
    DocumentSymbol, Location, Position, Range, ReferenceParams, SymbolKind, TextDocuments
} from 'vscode-languageserver'
import { TextDocument } from 'vscode-languageserver-textdocument'

import DocumentIndexer from '../../../src/indexing/DocumentIndexer'
import FileInfoIndex, { CodeInfo } from '../../../src/indexing/FileInfoIndex'
import Indexer from '../../../src/indexing/Indexer'
import { RequestType } from '../../../src/indexing/SymbolSearchService'
import { MatlabConnection } from '../../../src/lifecycle/MatlabCommunicationManager'
import MatlabLifecycleManager from '../../../src/lifecycle/MatlabLifecycleManager'
import NotificationService from '../../../src/notifications/NotificationService'
import NavigationSupportProvider from '../../../src/providers/navigation/NavigationSupportProvider'
import PathResolver from '../../../src/providers/navigation/PathResolver'
import { assertDeepStrictEqualIgnoringOrder } from '../../TestUtils'

type RangeTuple = [startLine: number, startCharacter: number, endLine: number, endCharacter: number]
type RawFunctionInfo = CodeInfo['globalScope']['functionScopes'][number]

const URI = 'file:///test.m'
const FUNCTION_RANGE: RangeTuple = [0, 0, 3, 3]
const FUNCTION_NAME_RANGE: RangeTuple = [0, 9, 0, 12]
const FUNCTION_CALL_RANGE: RangeTuple = [2, 0, 2, 3]

function toRange (range: RangeTuple): Range {
    return Range.create(...range)
}

function createRawFunction (
    name: string, nameRange: RangeTuple, functionRange: RangeTuple, nestedScopes: RawFunctionInfo[] = []
): RawFunctionInfo {
    return {
        declarationNameId: { name, range: nameRange },
        range: functionRange,
        isPublic: true,
        isPrototype: false,
        isConstructor: false,
        isStaticMethod: false,
        variableDefinitions: [],
        variableReferences: [],
        functionOrUnboundReferences: [],
        globals: [],
        nestedScopes,
        inputArgs: [],
        outputArgs: [],
        argumentsBlocks: []
    }
}

function createCodeInfo (functionScopes: RawFunctionInfo[] = []): CodeInfo {
    return {
        package: '',
        sections: [],
        classReferences: [],
        conditionalBlocks: [],
        hasClassInfo: false,
        globalScope: {
            variableDefinitions: [],
            variableReferences: [],
            functionOrUnboundReferences: [],
            globals: [],
            functionScopes
        }
    }
}

function createClassCodeInfo (): CodeInfo {
    const codeInfo = createCodeInfo()
    const nestedHelper = createRawFunction('nestedHelper', [6, 17, 6, 29], [6, 4, 7, 7])
    const method = createRawFunction('doWork', [5, 13, 5, 19], [5, 0, 8, 3], [nestedHelper])

    codeInfo.hasClassInfo = true
    codeInfo.globalScope.classScope = {
        declarationNameId: { name: 'Widget', range: [0, 9, 0, 15] },
        range: [0, 0, 10, 3],
        isPublic: true,
        baseClasses: [],
        propertiesBlocks: [{ name: 'properties', range: [1, 0, 3, 3] }],
        enumerationsBlocks: [],
        methodsBlocks: [{ name: 'methods', range: [4, 0, 9, 3] }],
        eventsBlocks: [],
        properties: [{ name: 'Value', range: [2, 4, 2, 9], isPublic: true }],
        enumerations: [],
        nestedScopes: [method]
    }
    return codeInfo
}

function createReferenceParams (includeDeclaration?: boolean): ReferenceParams {
    return {
        textDocument: { uri: URI },
        position: Position.create(0, 10),
        context: { includeDeclaration } as ReferenceParams['context']
    }
}

describe('NavigationSupportProvider', () => {
    let fileInfoIndex: FileInfoIndex
    let matlabLifecycleManager: MatlabLifecycleManager
    let documentIndexer: DocumentIndexer
    let documentManager: TextDocuments<TextDocument>
    let provider: NavigationSupportProvider

    beforeEach(() => {
        fileInfoIndex = new FileInfoIndex()
        matlabLifecycleManager = new MatlabLifecycleManager()
        documentIndexer = {
            ensureDocumentIndexIsUpdated: sinon.stub().resolves()
        } as unknown as DocumentIndexer
        documentManager = new TextDocuments(TextDocument)

        sinon.stub(matlabLifecycleManager, 'getMatlabConnection').resolves({} as MatlabConnection)
        sinon.stub(matlabLifecycleManager, 'isMatlabConnected').returns(true)
        sinon.stub(documentManager, 'get').returns(TextDocument.create(URI, 'matlab', 1, 'function foo\nend'))
        sinon.stub(NotificationService, 'sendNotification')

        provider = new NavigationSupportProvider(
            matlabLifecycleManager, fileInfoIndex, {} as Indexer, documentIndexer, {} as PathResolver
        )
    })

    afterEach(() => {
        sinon.restore()
    })

    describe('#handleDocumentSymbol', () => {
        it('uses declaration names for function selection ranges and nests local functions', async () => {
            const nestedFunction = createRawFunction('local', [1, 17, 1, 22], [1, 4, 2, 7])
            fileInfoIndex.parseAndStoreCodeInfo(URI, createCodeInfo([
                createRawFunction('foo', FUNCTION_NAME_RANGE, FUNCTION_RANGE, [nestedFunction])
            ]))

            const symbols = await provider.handleDocumentSymbol(URI, documentManager, RequestType.DocumentSymbol, true)

            assert.strictEqual(symbols.length, 1)
            const symbol = symbols[0]
            assert.ok(DocumentSymbol.is(symbol))
            assert.strictEqual(symbol.name, 'foo')
            assert.strictEqual(symbol.kind, SymbolKind.Function)
            assert.deepStrictEqual(symbol.range, toRange(FUNCTION_RANGE))
            assert.deepStrictEqual(symbol.selectionRange, toRange(FUNCTION_NAME_RANGE))
            assert.strictEqual(symbol.children?.length, 1)

            const child = symbol.children?.[0]
            assert.ok(child != null && DocumentSymbol.is(child))
            assert.strictEqual(child.name, 'local')
            assert.deepStrictEqual(child.range, toRange([1, 4, 2, 7]))
            assert.deepStrictEqual(child.selectionRange, toRange([1, 17, 1, 22]))
        })

        it('nests classdef members and methods with declaration selection ranges', async () => {
            fileInfoIndex.parseAndStoreCodeInfo(URI, createClassCodeInfo())

            const symbols = await provider.handleDocumentSymbol(URI, documentManager, RequestType.DocumentSymbol, true)

            assert.strictEqual(symbols.length, 1)
            const classSymbol = symbols[0]
            assert.ok(DocumentSymbol.is(classSymbol))
            assert.strictEqual(classSymbol.name, 'Widget')
            assert.strictEqual(classSymbol.kind, SymbolKind.Class)
            assert.deepStrictEqual(classSymbol.range, toRange([0, 0, 10, 3]))
            assert.deepStrictEqual(classSymbol.selectionRange, toRange([0, 9, 0, 15]))
            assert.deepStrictEqual(classSymbol.children?.map(child => child.name), ['Value', 'methods', 'properties', 'doWork'])

            const method = classSymbol.children?.find(child => child.name === 'doWork')
            assert.ok(method != null)
            assert.strictEqual(method.kind, SymbolKind.Method)
            assert.deepStrictEqual(method.range, toRange([5, 0, 8, 3]))
            assert.deepStrictEqual(method.selectionRange, toRange([5, 13, 5, 19]))
            assert.deepStrictEqual(method.children?.map(child => child.name), ['nestedHelper'])
        })

        it('preserves flat SymbolInformation results without hierarchical support', async () => {
            fileInfoIndex.parseAndStoreCodeInfo(URI, createClassCodeInfo())

            const symbols = await provider.handleDocumentSymbol(URI, documentManager, RequestType.DocumentSymbol)

            assert.ok(symbols.every(symbol => 'location' in symbol))
            assert.deepStrictEqual(
                symbols.map(symbol => symbol.name),
                ['Widget', 'Value', 'methods', 'properties', 'doWork', 'nestedHelper']
            )
            const classSymbol = symbols[0]
            assert.ok('location' in classSymbol)
            assert.deepStrictEqual(classSymbol.location.range, toRange([0, 0, 10, 3]))
            assert.ok(!('selectionRange' in classSymbol))
        })
    })

    describe('#handleDefOrRefRequest references', () => {
        beforeEach(() => {
            const codeInfo = createCodeInfo([createRawFunction('foo', FUNCTION_NAME_RANGE, FUNCTION_RANGE)])
            codeInfo.globalScope.functionOrUnboundReferences.push({
                name: 'foo',
                range: FUNCTION_CALL_RANGE,
                components: [{ name: 'foo', range: FUNCTION_CALL_RANGE }]
            })
            fileInfoIndex.parseAndStoreCodeInfo(URI, codeInfo)
        })

        async function findReferences (includeDeclaration?: boolean): Promise<Location[]> {
            return await provider.handleDefOrRefRequest(
                createReferenceParams(includeDeclaration), documentManager, RequestType.References
            )
        }

        it('includes the declaration by default', async () => {
            const references = await findReferences()

            assertDeepStrictEqualIgnoringOrder(references, [
                Location.create(URI, toRange(FUNCTION_CALL_RANGE)),
                Location.create(URI, toRange(FUNCTION_NAME_RANGE))
            ])
        })

        it('includes the declaration when includeDeclaration is true', async () => {
            const references = await findReferences(true)

            assertDeepStrictEqualIgnoringOrder(references, [
                Location.create(URI, toRange(FUNCTION_CALL_RANGE)),
                Location.create(URI, toRange(FUNCTION_NAME_RANGE))
            ])
        })

        it('omits the declaration when includeDeclaration is false', async () => {
            const references = await findReferences(false)

            assert.deepStrictEqual(references, [Location.create(URI, toRange(FUNCTION_CALL_RANGE))])
        })
    })
})
