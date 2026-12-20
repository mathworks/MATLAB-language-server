// Copyright 2026 The MathWorks, Inc.
import assert from 'assert'
import sinon from 'sinon'
import { ClientCapabilities, DidChangeConfigurationNotification } from 'vscode-languageserver'

import ClientConnection from '../../src/ClientConnection'
import ClientCapabilitiesManager from '../../src/lifecycle/ClientCapabilitiesManager'
import { ConfigurationManager } from '../../src/lifecycle/ConfigurationManager'
import getMockConnection from '../mocks/Connection.mock'

describe('ConfigurationManager', () => {
    let mockConnection: any
    let unhandledRejections: unknown[]
    const onUnhandledRejection = (reason: unknown): void => { unhandledRejections.push(reason) }

    beforeEach(() => {
        mockConnection = getMockConnection()
        ClientConnection._setConnection(mockConnection)

        unhandledRejections = []
        process.on('unhandledRejection', onUnhandledRejection)
    })

    afterEach(() => {
        process.off('unhandledRejection', onUnhandledRejection)
        ClientConnection._clearConnection()
        ClientCapabilitiesManager.initialize(null as unknown as ClientCapabilities)
        sinon.restore()
    })

    describe('setup', () => {
        it('should not register for configuration changes when dynamic registration is not supported', () => {
            ClientCapabilitiesManager.initialize({ workspace: { configuration: true } })

            new ConfigurationManager().setup()

            sinon.assert.notCalled(mockConnection.client.register)
            sinon.assert.calledOnce(mockConnection.onDidChangeConfiguration)
        })

        it('should register for configuration changes when dynamic registration is supported', () => {
            ClientCapabilitiesManager.initialize({
                workspace: { configuration: true, didChangeConfiguration: { dynamicRegistration: true } }
            })

            new ConfigurationManager().setup()

            sinon.assert.calledOnceWithExactly(mockConnection.client.register, DidChangeConfigurationNotification.type)
        })

        it('should not fail when the client rejects dynamic registration', async () => {
            ClientCapabilitiesManager.initialize({
                workspace: { configuration: true, didChangeConfiguration: { dynamicRegistration: true } }
            })
            mockConnection.client.register.rejects(new Error('Unhandled method client/registerCapability'))

            new ConfigurationManager().setup()

            // Allow the rejected registration promise to settle
            await new Promise(resolve => setImmediate(resolve))

            assert.deepStrictEqual(unhandledRejections, [])
            sinon.assert.calledOnce(mockConnection.onDidChangeConfiguration)
        })
    })
})
