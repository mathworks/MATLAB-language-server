// Copyright 2026 The MathWorks, Inc.

import assert from 'assert'
import sinon from 'sinon'

// Load ConfigurationManager first to resolve its circular import with CliUtils
import { Argument } from '../../src/lifecycle/ConfigurationManager'
import { getCliArgs } from '../../src/utils/CliUtils'

describe('CliUtils', () => {
    describe('#getCliArgs', () => {
        beforeEach(() => {
            // yargs exits the process on parse errors; surface them as test failures instead
            sinon.stub(process, 'exit').callsFake((code?: number) => {
                throw new Error(`process.exit(${String(code)}) called`)
            })
            sinon.stub(console, 'error')
        })

        afterEach(() => {
            sinon.restore()
        })

        it('should accept a launch argument value starting with "-" passed as a separate argument', () => {
            const args = getCliArgs(['--stdio', '--matlabLaunchCommandArgs', '-licmode onlinelicensing -nodisplay'])
            assert.strictEqual(args[Argument.MatlabLaunchCommandArguments], '-licmode onlinelicensing -nodisplay')
        })

        it('should accept a launch argument value starting with "-" passed with "="', () => {
            const args = getCliArgs(['--stdio', '--matlabLaunchCommandArgs=-licmode onlinelicensing -nodisplay'])
            assert.strictEqual(args[Argument.MatlabLaunchCommandArguments], '-licmode onlinelicensing -nodisplay')
        })

        it('should accept other free-form string values starting with "-"', () => {
            const args = getCliArgs(['--stdio', '--matlabInstallPath', '-matlab', '--snippetIgnoreList', '-foo;bar'])
            assert.strictEqual(args[Argument.MatlabInstallationPath], '-matlab')
            assert.strictEqual(args[Argument.SnippetIgnoreList], '-foo;bar')
        })

        it('should still parse flags following a launch argument value starting with "-"', () => {
            const args = getCliArgs(['--matlabLaunchCommandArgs', '-nodisplay', '--stdio', '--indexWorkspace'])
            assert.strictEqual(args[Argument.MatlabLaunchCommandArguments], '-nodisplay')
            assert.strictEqual((args as Record<string, unknown>).stdio, true)
            assert.strictEqual(args[Argument.ShouldIndexWorkspace], true)
        })
    })
})
