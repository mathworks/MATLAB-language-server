// Copyright 2026 The MathWorks, Inc.
import assert from 'assert'
import sinon from 'sinon'

import ClientConnection from '../../src/ClientConnection'
import { getWorkspaceFolders, setInitialWorkspaceFolders } from '../../src/utils/WorkspaceFolderUtils'
import getMockConnection from '../mocks/Connection.mock'

describe('WorkspaceFolderUtils', () => {
    let mockConnection: any

    beforeEach(() => {
        mockConnection = getMockConnection()
        ClientConnection._setConnection(mockConnection)
    })

    afterEach(() => {
        ClientConnection._clearConnection()
        setInitialWorkspaceFolders({ rootUri: null })
        sinon.restore()
    })

    describe('getWorkspaceFolders', () => {
        const requestError = new Error('no handler for method: workspace/workspaceFolders')

        it('should return the workspace folders from the client', async () => {
            const folders = [{ uri: 'file:///current', name: 'current' }]
            setInitialWorkspaceFolders({ workspaceFolders: [{ uri: 'file:///initial', name: 'initial' }], rootUri: null })
            mockConnection.workspace.getWorkspaceFolders.resolves(folders)

            assert.deepStrictEqual(await getWorkspaceFolders(), folders)
        })

        it('should fall back to the initialization workspace folders when the request fails', async () => {
            const folders = [{ uri: 'file:///initial', name: 'initial' }]
            setInitialWorkspaceFolders({ workspaceFolders: folders, rootUri: 'file:///root' })
            mockConnection.workspace.getWorkspaceFolders.rejects(requestError)

            assert.deepStrictEqual(await getWorkspaceFolders(), folders)
        })

        it('should fall back to the root URI when the request fails and no workspace folders were provided', async () => {
            setInitialWorkspaceFolders({ workspaceFolders: null, rootUri: 'file:///path/to/root' })
            mockConnection.workspace.getWorkspaceFolders.rejects(requestError)

            assert.deepStrictEqual(await getWorkspaceFolders(), [{ uri: 'file:///path/to/root', name: 'root' }])
        })

        it('should return null when the request fails and no folders were provided at initialization', async () => {
            setInitialWorkspaceFolders({ rootUri: null })
            mockConnection.workspace.getWorkspaceFolders.rejects(requestError)

            assert.strictEqual(await getWorkspaceFolders(), null)
        })
    })
})
