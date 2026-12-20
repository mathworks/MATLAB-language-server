// Copyright 2026 The MathWorks, Inc.
import assert from 'assert'
import sinon from 'sinon'
import { ResponseError, WorkspaceFolder } from 'vscode-languageserver'

import { getWorkspaceFolders, setInitialWorkspaceFolders } from '../../src/utils/WorkspaceFolderUtils'

describe('WorkspaceFolderUtils', () => {
    const initialFolders: WorkspaceFolder[] = [{ uri: 'file:///initial', name: 'initial' }]

    function getMockConnection (getWorkspaceFoldersStub: sinon.SinonStub): any {
        return { workspace: { getWorkspaceFolders: getWorkspaceFoldersStub } }
    }

    afterEach(() => {
        setInitialWorkspaceFolders(null)
        sinon.restore()
    })

    it('should return the folders reported by the client', async () => {
        const current: WorkspaceFolder[] = [{ uri: 'file:///current', name: 'current' }]
        setInitialWorkspaceFolders(initialFolders)

        const result = await getWorkspaceFolders(getMockConnection(sinon.stub().resolves(current)))

        assert.deepStrictEqual(result, current)
    })

    it('should fall back to the initialize folders when the client request fails', async () => {
        setInitialWorkspaceFolders(initialFolders)
        const failingRequest = sinon.stub().rejects(new ResponseError(0, 'no handler for method: workspace/workspaceFolders'))

        const result = await getWorkspaceFolders(getMockConnection(failingRequest))

        assert.deepStrictEqual(result, initialFolders)
    })

    it('should return null when the request fails and no initialize folders were sent', async () => {
        setInitialWorkspaceFolders(undefined)
        const failingRequest = sinon.stub().rejects(new ResponseError(-32601, 'Unhandled method workspace/workspaceFolders'))

        const result = await getWorkspaceFolders(getMockConnection(failingRequest))

        assert.strictEqual(result, null)
    })
})
