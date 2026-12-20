// Copyright 2026 The MathWorks, Inc.
import assert from 'assert'
import sinon from 'sinon'
import { ClientCapabilities } from 'vscode-languageserver'

import ClientConnection from '../../src/ClientConnection'
import WorkspaceIndexer from '../../src/indexing/WorkspaceIndexer'
import ClientCapabilitiesManager from '../../src/lifecycle/ClientCapabilitiesManager'
import ConfigurationManager from '../../src/lifecycle/ConfigurationManager'
import { setInitialWorkspaceFolders } from '../../src/utils/WorkspaceFolderUtils'
import getMockConnection from '../mocks/Connection.mock'

describe('WorkspaceIndexer', () => {
    let mockConnection: any
    let mockIndexer: any

    beforeEach(() => {
        mockConnection = getMockConnection()
        ClientConnection._setConnection(mockConnection)

        mockIndexer = { indexFolders: sinon.stub() }
        sinon.stub(ConfigurationManager, 'getConfiguration').resolves({ indexWorkspace: true } as any)

        ClientCapabilitiesManager.initialize({ workspace: { workspaceFolders: true } })
    })

    afterEach(() => {
        ClientConnection._clearConnection()
        ClientCapabilitiesManager.initialize(null as unknown as ClientCapabilities)
        setInitialWorkspaceFolders({ rootUri: null })
        sinon.restore()
    })

    describe('indexWorkspace', () => {
        it('should index the workspace folders returned by the client', async () => {
            mockConnection.workspace.getWorkspaceFolders.resolves([{ uri: 'file:///workspace', name: 'workspace' }])

            const workspaceIndexer = new WorkspaceIndexer(mockIndexer)
            workspaceIndexer.setupCallbacks()
            await workspaceIndexer.indexWorkspace()

            sinon.assert.calledOnceWithExactly(mockIndexer.indexFolders, ['file:///workspace'])
        })

        it('should not reject when the workspace folders request fails', async () => {
            mockConnection.workspace.getWorkspaceFolders.rejects(new Error('no handler for method: workspace/workspaceFolders'))

            const workspaceIndexer = new WorkspaceIndexer(mockIndexer)
            workspaceIndexer.setupCallbacks()

            await assert.doesNotReject(workspaceIndexer.indexWorkspace())
        })

        it('should index the initialization workspace folders when the workspace folders request fails', async () => {
            setInitialWorkspaceFolders({ workspaceFolders: [{ uri: 'file:///initial', name: 'initial' }], rootUri: null })
            mockConnection.workspace.getWorkspaceFolders.rejects(new Error('no handler for method: workspace/workspaceFolders'))

            const workspaceIndexer = new WorkspaceIndexer(mockIndexer)
            workspaceIndexer.setupCallbacks()
            await workspaceIndexer.indexWorkspace()

            sinon.assert.calledOnceWithExactly(mockIndexer.indexFolders, ['file:///initial'])
        })
    })
})
