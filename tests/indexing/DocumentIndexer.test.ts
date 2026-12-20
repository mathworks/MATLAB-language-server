// Copyright 2026 The MathWorks, Inc.

import assert from 'assert'
import sinon from 'sinon'

import { TextDocument } from 'vscode-languageserver-textdocument'
import DocumentIndexer from '../../src/indexing/DocumentIndexer'
import Indexer from '../../src/indexing/Indexer'
import FileInfoIndex, { MatlabCodeInfo } from '../../src/indexing/FileInfoIndex'

interface PendingIndex {
    text: string
    resolve: () => void
}

describe('DocumentIndexer', () => {
    const URI = 'file:///test.m'
    const OLD_TEXT = 'function foo\nend\n'
    const NEW_TEXT = 'function foo\n    x = 1;\nend\n'

    let fileInfoIndex: FileInfoIndex
    let indexer: sinon.SinonStubbedInstance<Indexer>
    let documentIndexer: DocumentIndexer
    let pendingIndexes: PendingIndex[]

    const getCachedText = (): string | undefined => {
        return (fileInfoIndex.codeInfoCache.get(URI) as unknown as { text: string } | undefined)?.text
    }

    const flushPromises = async (): Promise<void> => {
        for (let i = 0; i < 10; i++) {
            await Promise.resolve()
        }
    }

    beforeEach(() => {
        fileInfoIndex = new FileInfoIndex()
        pendingIndexes = []

        // Fake indexer whose indexing operations only complete when explicitly resolved by the test
        indexer = sinon.createStubInstance(Indexer)
        indexer.indexDocument.callsFake(async (textDocument: TextDocument) => {
            const text = textDocument.getText()
            await new Promise<void>(resolve => pendingIndexes.push({ text, resolve }))
            fileInfoIndex.codeInfoCache.set(textDocument.uri, { text } as unknown as MatlabCodeInfo)
        })

        documentIndexer = new DocumentIndexer(indexer, fileInfoIndex)
    })

    afterEach(() => {
        sinon.restore()
    })

    it('should not resolve with stale index when a re-index is in flight', async () => {
        const oldDocument = TextDocument.create(URI, 'matlab', 1, OLD_TEXT)
        fileInfoIndex.codeInfoCache.set(URI, { text: OLD_TEXT } as unknown as MatlabCodeInfo)

        // Document re-opened with modified content, triggering an index (e.g. from onDidOpen)
        const newDocument = TextDocument.update(oldDocument, [{ text: NEW_TEXT }], 2)
        documentIndexer.indexDocument(newDocument)

        let isResolved = false
        const ensurePromise = documentIndexer.ensureDocumentIndexIsUpdated(newDocument).then(() => {
            isResolved = true
        })
        await flushPromises()

        assert.strictEqual(isResolved, false, 'Should wait for the in-flight index to finish')

        pendingIndexes.forEach(pending => pending.resolve())
        await flushPromises()
        pendingIndexes.forEach(pending => pending.resolve())
        await ensurePromise

        assert.strictEqual(getCachedText(), NEW_TEXT, 'Index should reflect the latest document content')
    })

    it('should re-index when the document changed while an older index was in flight', async () => {
        const document = TextDocument.create(URI, 'matlab', 1, OLD_TEXT)
        fileInfoIndex.codeInfoCache.set(URI, { text: OLD_TEXT } as unknown as MatlabCodeInfo)
        documentIndexer.indexDocument(document)
        await flushPromises()

        // Content changes before the first index completes
        TextDocument.update(document, [{ text: NEW_TEXT }], 2)
        const ensurePromise = documentIndexer.ensureDocumentIndexIsUpdated(document)
        await flushPromises()

        // Complete indexing operations one at a time, oldest first
        while (pendingIndexes.length > 0) {
            pendingIndexes.shift()?.resolve()
            await flushPromises()
        }
        await ensurePromise

        assert.strictEqual(getCachedText(), NEW_TEXT, 'Index should reflect the latest document content')
    })

    it('should not let an older index overwrite a newer one', async () => {
        const document = TextDocument.create(URI, 'matlab', 1, OLD_TEXT)
        documentIndexer.indexDocument(document)
        await flushPromises()

        TextDocument.update(document, [{ text: NEW_TEXT }], 2)
        documentIndexer.indexDocument(document)
        await flushPromises()

        // Complete indexing operations newest first
        while (pendingIndexes.length > 0) {
            pendingIndexes.pop()?.resolve()
            await flushPromises()
        }

        assert.strictEqual(getCachedText(), NEW_TEXT, 'Older index should not overwrite newer index')
    })

    it('should not re-index when the index is already up to date', async () => {
        const document = TextDocument.create(URI, 'matlab', 1, OLD_TEXT)
        documentIndexer.indexDocument(document)
        await flushPromises()
        pendingIndexes.shift()?.resolve()
        await flushPromises()

        await documentIndexer.ensureDocumentIndexIsUpdated(document)

        sinon.assert.calledOnce(indexer.indexDocument)
        assert.strictEqual(getCachedText(), OLD_TEXT)
    })
})
