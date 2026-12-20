// Copyright 2026 The MathWorks, Inc.
import assert from 'assert'
import path from 'path'
import sinon from 'sinon'
import { URI } from 'vscode-uri'

import ClientConnection from '../../src/ClientConnection'
import PathSynchronizer from '../../src/lifecycle/PathSynchronizer'
import { IMVM, MatlabMVMConnectionState } from '../../src/mvm/impl/MVM'
import { setInitialWorkspaceFolders } from '../../src/utils/WorkspaceFolderUtils'
import getMockConnection from '../mocks/Connection.mock'
import getMockMvm from '../mocks/Mvm.mock'

describe('PathSynchronizer', () => {
    let mockConnection: any
    let mockMvm: any
    let unhandledRejections: unknown[]
    const onUnhandledRejection = (reason: unknown): void => { unhandledRejections.push(reason) }

    beforeEach(() => {
        mockConnection = getMockConnection()
        ClientConnection._setConnection(mockConnection)

        mockMvm = getMockMvm()
        mockMvm.isReady.returns(true)
        mockMvm.feval.resolves({ result: [] })

        unhandledRejections = []
        process.on('unhandledRejection', onUnhandledRejection)
    })

    afterEach(() => {
        process.off('unhandledRejection', onUnhandledRejection)
        ClientConnection._clearConnection()
        setInitialWorkspaceFolders({ rootUri: null })
        sinon.restore()
    })

    async function connectMvm (): Promise<void> {
        mockMvm._emitEvent(IMVM.Events.stateChange, MatlabMVMConnectionState.CONNECTED)

        // Allow async operations to settle
        await new Promise(resolve => setImmediate(resolve))
    }

    it('should not fail when the workspace folders request fails', async () => {
        mockConnection.workspace.getWorkspaceFolders.rejects(new Error('no handler for method: workspace/workspaceFolders'))

        new PathSynchronizer({} as any, mockMvm).initialize()
        await connectMvm()

        assert.deepStrictEqual(unhandledRejections, [])
        sinon.assert.notCalled(mockMvm.feval)
    })

    it('should synchronize the initialization workspace folders when the workspace folders request fails', async () => {
        const folderUri = URI.file(path.resolve('initial')).toString()
        const folderPath = path.normalize(URI.parse(folderUri).fsPath)
        setInitialWorkspaceFolders({ workspaceFolders: [{ uri: folderUri, name: 'initial' }], rootUri: null })
        mockConnection.workspace.getWorkspaceFolders.rejects(new Error('no handler for method: workspace/workspaceFolders'))

        new PathSynchronizer({} as any, mockMvm).initialize()
        await connectMvm()

        assert.deepStrictEqual(unhandledRejections, [])
        sinon.assert.calledWith(mockMvm.feval, 'cd', 0, [folderPath])
        sinon.assert.calledWith(mockMvm.feval, 'addpath', 0, [folderPath])
    })
})
