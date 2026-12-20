// Copyright 2026 The MathWorks, Inc.

import sinon from 'sinon'
import { TextDocument } from 'vscode-languageserver-textdocument'
import ClientConnection from '../../../src/ClientConnection'
import { MatlabConnection } from '../../../src/lifecycle/MatlabCommunicationManager'
import MatlabLifecycleManager from '../../../src/lifecycle/MatlabLifecycleManager'
import LintingSupportProvider from '../../../src/providers/linting/LintingSupportProvider'
import getMockConnection from '../../mocks/Connection.mock'
import getMockMvm from '../../mocks/Mvm.mock'

describe('LintingSupportProvider', () => {
    const uri = 'file:///test.m'
    const document = TextDocument.create(uri, 'matlab', 1, 'x = 1')
    const result = { result: [[['L 1 (C 1): NASGU: ML1: Unused variable.']]] }
    let provider: LintingSupportProvider
    let feval: sinon.SinonStub
    let sendDiagnostics: sinon.SinonStub

    beforeEach(() => {
        sendDiagnostics = sinon.stub()
        ClientConnection._setConnection({ ...getMockConnection(), sendDiagnostics })
        const lifecycle = new MatlabLifecycleManager()
        sinon.stub(lifecycle, 'getMatlabConnection').resolves(sinon.createStubInstance(MatlabConnection))
        const mvm = getMockMvm()
        mvm.isReady.returns(true)
        feval = mvm.feval
        feval.resolves(result)
        provider = new LintingSupportProvider(lifecycle, mvm)
    })

    afterEach(() => {
        sinon.restore()
        ClientConnection._clearConnection()
    })

    it('does not republish diagnostics when an in-flight lint completes after close', async () => {
        const pendingResult = sinon.promise<typeof result>()
        feval.returns(pendingResult)

        const lint = provider.lintDocument(document)
        await new Promise<void>(resolve => setImmediate(resolve))
        sinon.assert.calledOnce(feval)
        provider.clearDiagnosticsForDocument(document)
        pendingResult.resolve(result)
        await lint

        sinon.assert.calledOnceWithExactly(sendDiagnostics, { uri, diagnostics: [] })
    })

    it('cancels queued linting on close', async () => {
        const clock = sinon.useFakeTimers()
        provider.queueLintingForDocument(document)
        provider.clearDiagnosticsForDocument(document)
        await clock.runAllAsync()

        sinon.assert.notCalled(feval)
        sinon.assert.calledOnceWithExactly(sendDiagnostics, { uri, diagnostics: [] })
    })

    it('publishes diagnostics when the document is reopened', async () => {
        const pendingResult = sinon.promise<typeof result>()
        feval.onFirstCall().returns(pendingResult)
        const oldLint = provider.lintDocument(document)
        await new Promise<void>(resolve => setImmediate(resolve))
        provider.clearDiagnosticsForDocument(document)

        const reopened = TextDocument.create(uri, 'matlab', 1, 'y = 2')
        await provider.lintDocument(reopened)
        pendingResult.resolve(result)
        await oldLint

        sinon.assert.calledTwice(sendDiagnostics)
        sinon.assert.calledWithMatch(sendDiagnostics.secondCall, { uri })
        sinon.assert.calledWithMatch(sendDiagnostics.secondCall, sinon.match.hasNested('diagnostics[0].code', 'NASGU'))
    })
})
