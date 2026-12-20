// Copyright 2026 The MathWorks, Inc.

import { WorkspaceFolder } from 'vscode-languageserver'
import { Connection } from '../ClientConnection'
import Logger from '../logging/Logger'

let initialWorkspaceFolders: WorkspaceFolder[] | null = null

/**
 * Stores the workspace folders sent by the client in the `initialize` request.
 *
 * @param folders The `workspaceFolders` field of the InitializeParams
 */
export function setInitialWorkspaceFolders (folders: WorkspaceFolder[] | null | undefined): void {
    initialWorkspaceFolders = folders ?? null
}

/**
 * Requests the current workspace folders from the client.
 *
 * Some clients advertise workspace folder support but answer the
 * `workspace/workspaceFolders` request with an error. Rather than letting the
 * rejection escape (which crashes the server), fall back to the folders sent
 * in the `initialize` request.
 *
 * @param connection The client connection
 * @returns The workspace folders, or null if none are known
 */
export async function getWorkspaceFolders (connection: Connection): Promise<WorkspaceFolder[] | null> {
    try {
        return await connection.workspace.getWorkspaceFolders()
    } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        Logger.warn(`Client failed workspace/workspaceFolders request (${reason}); using folders from initialize request`)
        return initialWorkspaceFolders
    }
}
