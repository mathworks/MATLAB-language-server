// Copyright 2022 - 2026 The MathWorks, Inc.

import { TextDocument } from 'vscode-languageserver-textdocument'
import Indexer from './Indexer'
import FileInfoIndex, { MatlabCodeInfo } from './FileInfoIndex'

const INDEXING_DELAY = 500 // Delay (in ms) after keystroke before attempting to re-index the document

/**
 * Handles indexing a currently open document to gather data about classes,
 * functions, and variables.
 */
export default class DocumentIndexer {
    private readonly pendingFilesToIndex = new Map<string, NodeJS.Timeout>()
    private readonly inFlightIndexing = new Map<string, Promise<void>>() // Maps URI to its latest indexing operation
    private readonly indexedText = new WeakMap<MatlabCodeInfo, string>() // Maps cached code info to the text it was computed from
    private onIndexed?: (uri: string) => void

    constructor (
        private readonly indexer: Indexer,
        private readonly fileInfoIndex: FileInfoIndex
    ) {}

    /**
     * Queues a document to be indexed. This handles debouncing so that
     * indexing is not performed on every keystroke.
     *
     * @param textDocument The document to be indexed
     */
    queueIndexingForDocument (textDocument: TextDocument): void {
        const uri = textDocument.uri
        this.clearTimerForDocumentUri(uri)
        this.pendingFilesToIndex.set(
            uri,
            setTimeout(() => {
                this.indexDocument(textDocument)
            }, INDEXING_DELAY) // Specify timeout for debouncing, to avoid re-indexing every keystroke while a user types
        )
    }

    /**
     * Indexes the document and caches the data.
     *
     * @param textDocument The document being indexed
     */
    indexDocument (textDocument: TextDocument): void {
        void this.indexDocumentSerially(textDocument)
        this.onIndexed?.(textDocument.uri)
    }

    /**
     * Indexes the document once any in-flight indexing for the same document has
     * completed. Serializing indexing per document ensures that the results from an
     * older version of the document cannot overwrite the results from a newer version.
     *
     * @param textDocument The document being indexed
     */
    private async indexDocumentSerially (textDocument: TextDocument): Promise<void> {
        const uri = textDocument.uri
        const previousIndexing = this.inFlightIndexing.get(uri) ?? Promise.resolve()

        const currentIndexing = previousIndexing.catch(() => {}).then(async () => {
            const text = textDocument.getText()
            const previousCodeInfo = this.fileInfoIndex.codeInfoCache.get(uri)

            await this.indexer.indexDocument(textDocument)

            const codeInfo = this.fileInfoIndex.codeInfoCache.get(uri)
            if (codeInfo != null && codeInfo !== previousCodeInfo) {
                this.indexedText.set(codeInfo, text)
            }
        })
        this.inFlightIndexing.set(uri, currentIndexing)

        try {
            await currentIndexing
        } finally {
            if (this.inFlightIndexing.get(uri) === currentIndexing) {
                this.inFlightIndexing.delete(uri)
            }
        }
    }

    /**
     * Determines whether the cached index for the document reflects its current content.
     *
     * @param textDocument The document
     * @returns true if the document's index is up to date, false otherwise
     */
    private isDocumentIndexUpToDate (textDocument: TextDocument): boolean {
        const codeInfo = this.fileInfoIndex.codeInfoCache.get(textDocument.uri)
        if (codeInfo == null) {
            return false
        }

        // Code info which was not indexed from an open document (e.g. from workspace indexing)
        // is assumed to be up to date, as it was before
        const text = this.indexedText.get(codeInfo)
        return text === undefined || text === textDocument.getText()
    }

    /**
     * Clears any active indexing timers for the provided document URI.
     *
     * @param uri The document URI
     */
    private clearTimerForDocumentUri (uri: string): void {
        const timerId = this.pendingFilesToIndex.get(uri)
        if (timerId != null) {
            clearTimeout(timerId)
            this.pendingFilesToIndex.delete(uri)
        }
    }

    /**
     * Ensure that @param textDocument is fully indexed and up to date by flushing any pending indexing tasks
     * and then forcing an index. This is intended to service requests like documentSymbols where returning
     * stale info could be confusing.
     *
     * @param textDocument The document to index
     */
    async ensureDocumentIndexIsUpdated (textDocument: TextDocument): Promise<void> {
        const uri = textDocument.uri
        const hasPendingIndexing = this.pendingFilesToIndex.has(uri)
        this.clearTimerForDocumentUri(uri)

        // Wait for any in-flight indexing to complete, as it may be for newer content than is currently cached
        await this.inFlightIndexing.get(uri)?.catch(() => {})

        if (hasPendingIndexing || !this.isDocumentIndexUpToDate(textDocument)) {
            await this.indexDocumentSerially(textDocument)
        }

        this.onIndexed?.(uri)
    }

    setOnIndexed (callback: (uri: string) => void): void {
        this.onIndexed = callback
    }
}
