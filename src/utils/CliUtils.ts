// Copyright 2022 - 2023 The MathWorks, Inc.

import * as yargs from 'yargs'
import { hideBin } from 'yargs/helpers'
import { Argument } from '../lifecycle/ConfigurationManager'

export interface CliArgs {
    [Argument.MatlabLaunchCommandArguments]?: string
    [Argument.MatlabInstallationPath]?: string
    [Argument.MatlabConnectionTiming]?: string
    [Argument.ShouldIndexWorkspace]?: boolean
    [Argument.MatlabUrl]?: string
    [Argument.SnippetIgnoreList]?: string
}

/**
 * Creates a yargs parser to extract command line arguments.
 *
 * @returns The parsed command line arguments
 */
function makeParser (): yargs.Argv<CliArgs> {
    const argParser = yargs.option(Argument.MatlabLaunchCommandArguments, {
        description: 'Arguments passed to MATLAB when launching',
        type: 'string',
        requiresArg: true
    }).option(Argument.MatlabInstallationPath, {
        description: 'The full path to the top-level directory of the MATLAB installation. If not specified, the environment path will be checked for the location of the `matlab` executable.',
        type: 'string',
        default: ''
    }).option(Argument.MatlabConnectionTiming, {
        description: 'When the language server should attempt to connect to MATLAB.',
        type: 'string',
        default: 'onStart',
        choices: ['onStart', 'onDemand', 'never']
    }).option(Argument.ShouldIndexWorkspace, {
        boolean: true,
        default: false,
        description: 'Whether or not the user\'s workspace should be indexed.',
        requiresArg: false
    }).option(Argument.MatlabUrl, {
        type: 'string',
        description: 'URL for communicating with an existing MATLAB instance',
        requiresArg: true
    }).option(Argument.SnippetIgnoreList, {
        type: 'string',
        description: 'A semi-colon separated list of MATLAB code snippets to ignore',
        default: ''
    }).usage(
        'Usage: $0 {--node-ipc | --stdio | --socket=socket} options\n' +
        '\n' +
        '\tAn LSP server for MATLAB. This is meant to be invoked from an editor or IDE.\n'
    ).group(
        ['node-ipc', 'stdio', 'socket'],
        'Required IPC flag'
    ).option('node-ipc', {
        description: 'Use Node IPC'
    }).option('stdio', {
        description: 'Use stdio for IPC'
    }).option('socket', {
        description: 'Use specified socket for IPC',
        requiresArg: true
    }).help('help').alias('h', 'help')

    return argParser
}

/**
 * Parse the command line arguments.
 *
 * @param args If provided, these are the arguments to parse. Otherwise, the true
 * command line arguments will be parsed. This is primarily meant for testing.
 * @returns The parsed CLI arguments
 */
export function getCliArgs (args?: string[]): CliArgs {
    const cliParser = makeParser()
    return cliParser.parseSync(joinDashPrefixedValues(args ?? hideBin(process.argv)))
}

/**
 * yargs treats any token beginning with "-" as a new flag, so a value such as
 * `--matlabLaunchCommandArgs "-nosplash -nodisplay"` is rejected. For options whose
 * values may legitimately begin with "-", merge the option and its value into the
 * `--option=value` form, which yargs parses correctly.
 *
 * The following token is left alone if it is a long option (e.g. `--stdio`) or the
 * help flag, so that omitting a value still behaves as before.
 *
 * @param args The command line arguments
 * @returns The arguments with dash-prefixed option values joined to their option
 */
function joinDashPrefixedValues (args: string[]): string[] {
    // Defined here rather than at module scope to avoid the circular import with ConfigurationManager
    const dashValueOptions: string[] = [
        Argument.MatlabLaunchCommandArguments,
        Argument.MatlabInstallationPath,
        Argument.SnippetIgnoreList
    ]
    const result: string[] = []

    for (let i = 0; i < args.length; i++) {
        const arg = args[i]

        if (arg === '--') {
            result.push(...args.slice(i))
            break
        }

        const next = args[i + 1]
        const isDashPrefixedValue = i + 1 < args.length &&
            next.startsWith('-') &&
            !next.startsWith('--') &&
            next !== '-h'

        if (isDashPrefixedValue && dashValueOptions.some(option => arg === `--${option}`)) {
            result.push(`${arg}=${next}`)
            i++
        } else {
            result.push(arg)
        }
    }

    return result
}
