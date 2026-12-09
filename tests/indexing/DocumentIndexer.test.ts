// Copyright 2026 The MathWorks, Inc.

import assert from 'assert'
import sinon from 'sinon'
import { Range, TextDocuments } from 'vscode-languageserver'
import { TextDocument } from 'vscode-languageserver-textdocument'
import DocumentIndexer from '../../src/indexing/DocumentIndexer'
import FileInfoIndex, { CodeInfo } from '../../src/indexing/FileInfoIndex'
import Indexer from '../../src/indexing/Indexer'
import MatlabLifecycleManager from '../../src/lifecycle/MatlabLifecycleManager'
import { MatlabConnection } from '../../src/lifecycle/MatlabCommunicationManager'
import NavigationSupportProvider from '../../src/providers/navigation/NavigationSupportProvider'
import PathResolver from '../../src/providers/navigation/PathResolver'
import NotificationService from '../../src/notifications/NotificationService'
import { RequestType } from '../../src/indexing/SymbolSearchService'
import getMockMvm from '../mocks/Mvm.mock'

interface Deferred {
    promise: Promise<void>
    resolve: () => void
}

function createDeferred (): Deferred {
    let resolvePromise!: () => void
    const promise = new Promise<void>(resolve => {
        resolvePromise = resolve
    })
    return { promise, resolve: resolvePromise }
}

function nextEventLoopTurn (): Promise<void> {
    return new Promise(resolve => {
        setImmediate(resolve)
    })
}

function createRawCodeInfo (functionName: string, line: number): CodeInfo {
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
            functionScopes: [{
                declarationNameId: {
                    name: functionName,
                    range: [line, 9, line, 9 + functionName.length]
                },
                range: [line, 0, line + 1, 3],
                isPublic: true,
                isPrototype: false,
                isConstructor: false,
                isStaticMethod: false,
                variableDefinitions: [],
                variableReferences: [],
                functionOrUnboundReferences: [],
                globals: [],
                nestedScopes: [],
                inputArgs: [],
                outputArgs: [],
                argumentsBlocks: []
            }]
        }
    }
}

describe('DocumentIndexer', () => {
    const uri = 'file:///test.m'

    let fileInfoIndex: FileInfoIndex
    let matlabLifecycleManager: MatlabLifecycleManager
    let indexer: Indexer
    let documentIndexer: DocumentIndexer

    beforeEach(() => {
        fileInfoIndex = new FileInfoIndex()
        matlabLifecycleManager = new MatlabLifecycleManager()
        indexer = new Indexer(matlabLifecycleManager, getMockMvm(), fileInfoIndex)
        documentIndexer = new DocumentIndexer(indexer, fileInfoIndex)
        sinon.stub(NotificationService, 'sendNotification')
    })

    afterEach(() => {
        sinon.restore()
    })

    it('returns fresh symbol ranges when documentSymbol immediately follows didOpen', async () => {
        fileInfoIndex.parseAndStoreCodeInfo(uri, createRawCodeInfo('oldFunction', 0))

        const modifiedDocument = TextDocument.create(uri, 'matlab', 2, 'function newFunction()\nend')
        const allowIndexingToFinish = createDeferred()
        sinon.stub(indexer, 'indexDocument').callsFake(async textDocument => {
            await allowIndexingToFinish.promise
            fileInfoIndex.parseAndStoreCodeInfo(textDocument.uri, createRawCodeInfo('newFunction', 7))
        })

        sinon.stub(matlabLifecycleManager, 'isMatlabConnected').returns(true)
        sinon.stub(matlabLifecycleManager, 'getMatlabConnection').resolves({} as MatlabConnection)
        const documentManager = new TextDocuments(TextDocument)
        sinon.stub(documentManager, 'get').returns(modifiedDocument)
        const navigationSupportProvider = new NavigationSupportProvider(
            matlabLifecycleManager, fileInfoIndex, indexer, documentIndexer, {} as PathResolver
        )

        // Match the unawaited didOpen handler followed immediately by a documentSymbol request.
        documentIndexer.indexDocument(modifiedDocument)
        const symbolsPromise = navigationSupportProvider.handleDocumentSymbol(
            uri, documentManager, RequestType.DocumentSymbol
        )

        // Let a provider which fails to await indexing return the stale cached symbols.
        await nextEventLoopTurn()
        allowIndexingToFinish.resolve()
        const symbols = await symbolsPromise

        assert.strictEqual(symbols.length, 1)
        assert.strictEqual(symbols[0].name, 'newFunction')
        assert.deepStrictEqual(symbols[0].location.range, Range.create(7, 0, 8, 3))
    })

    it('prevents a stale asynchronous completion from overwriting newer content', async () => {
        fileInfoIndex.parseAndStoreCodeInfo(uri, createRawCodeInfo('cachedFunction', 0))

        const indexingRequests: Array<{ functionName: string, completion: Deferred }> = []
        sinon.stub(indexer, 'indexDocument').callsFake(textDocument => {
            const completion = createDeferred()
            const functionName = textDocument.getText()
            indexingRequests.push({ functionName, completion })
            return completion.promise.then(() => {
                const line = functionName === 'newFunction' ? 5 : 1
                fileInfoIndex.parseAndStoreCodeInfo(uri, createRawCodeInfo(functionName, line))
            })
        })

        documentIndexer.indexDocument(TextDocument.create(uri, 'matlab', 1, 'oldFunction'))
        documentIndexer.indexDocument(TextDocument.create(uri, 'matlab', 2, 'newFunction'))
        const updatedDocument = TextDocument.create(uri, 'matlab', 2, 'newFunction')
        const ensureUpdatedPromise = documentIndexer.ensureDocumentIndexIsUpdated(updatedDocument)

        // If indexing overlaps, complete the newer parse first to expose the stale overwrite.
        indexingRequests[1]?.completion.resolve()
        await nextEventLoopTurn()

        indexingRequests[0].completion.resolve()
        await nextEventLoopTurn()

        // With serialized indexing, the newer request starts only after the stale request finishes.
        assert.strictEqual(indexingRequests[1].functionName, 'newFunction')
        indexingRequests[1].completion.resolve()
        await ensureUpdatedPromise

        const cachedFunctions = fileInfoIndex.codeInfoCache.get(uri)?.globalScopeInfo.functionScopes
        assert.strictEqual(cachedFunctions?.has('newFunction'), true)
        assert.strictEqual(cachedFunctions?.has('oldFunction'), false)
    })

    it('coalesces update requests onto the current indexing task', async () => {
        const allowIndexingToFinish = createDeferred()
        const indexDocumentStub = sinon.stub(indexer, 'indexDocument').callsFake(async textDocument => {
            await allowIndexingToFinish.promise
            fileInfoIndex.parseAndStoreCodeInfo(textDocument.uri, createRawCodeInfo('newFunction', 3))
        })
        const textDocument = TextDocument.create(uri, 'matlab', 1, 'function newFunction()\nend')

        documentIndexer.indexDocument(textDocument)
        const firstUpdate = documentIndexer.ensureDocumentIndexIsUpdated(textDocument)
        const secondUpdate = documentIndexer.ensureDocumentIndexIsUpdated(textDocument)
        allowIndexingToFinish.resolve()
        await Promise.all([firstUpdate, secondUpdate])

        assert.strictEqual(indexDocumentStub.callCount, 1)
    })
})
