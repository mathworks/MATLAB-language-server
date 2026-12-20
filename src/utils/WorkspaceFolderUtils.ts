// Copyright 2026 The MathWorks, Inc.

import { InitializeParams, WorkspaceFolder } from 'vscode-languageserver'
import { URI, Utils } from 'vscode-uri'
import ClientConnection from '../ClientConnection'
import Logger from '../logging/Logger'

// Workspace folders provided by the client in the initialize request
let initialWorkspaceFolders: WorkspaceFolder[] | null = null

/**
 * Caches the workspace folders provided in the initialize request, so that they can be
 * used if the client fails to respond to `workspace/workspaceFolders` requests.
 *
 * @param params The initialize request parameters
 */
export function setInitialWorkspaceFolders (params: Pick<InitializeParams, 'workspaceFolders' | 'rootUri'>): void {
    if (params.workspaceFolders != null) {
        initialWorkspaceFolders = params.workspaceFolders
    } else if (params.rootUri != null) {
        initialWorkspaceFolders = [{ uri: params.rootUri, name: Utils.basename(URI.parse(params.rootUri)) }]
    } else {
        initialWorkspaceFolders = null
    }
}

/**
 * Requests the current workspace folders from the client.
 *
 * Some clients advertise workspace folder support but do not handle the
 * `workspace/workspaceFolders` request. In that case, the error is logged and the
 * workspace folders provided in the initialize request are returned instead.
 *
 * @returns The workspace folders, or null if none are available
 */
export async function getWorkspaceFolders (): Promise<WorkspaceFolder[] | null> {
    try {
        return await ClientConnection.getConnection().workspace.getWorkspaceFolders()
    } catch (err) {
        Logger.warn(`Unable to request workspace folders from client, using folders provided at initialization: ${String(err)}`)
        return initialWorkspaceFolders
    }
}
