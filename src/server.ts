// Copyright 2022 - 2026 The MathWorks, Inc.

import { TextDocument } from 'vscode-languageserver-textdocument'
import { InitializeParams, InitializeResult, TextDocuments, SemanticTokensRequest, SemanticTokensParams } from 'vscode-languageserver/node'
import DocumentIndexer from './indexing/DocumentIndexer'
import WorkspaceIndexer from './indexing/WorkspaceIndexer'
import ClientCapabilitiesManager from './lifecycle/ClientCapabilitiesManager'
import ConfigurationManager, { ConnectionTiming } from './lifecycle/ConfigurationManager'
import MatlabLifecycleManager from './lifecycle/MatlabLifecycleManager'
import Logger from './logging/Logger'
import { Actions, reportTelemetryAction } from './logging/TelemetryUtils'
import NotificationService, { Notification } from './notifications/NotificationService'
import CompletionSupportProvider from './providers/completion/CompletionSupportProvider'
import FormatSupportProvider from './providers/formatting/FormatSupportProvider'
import LintingSupportProvider from './providers/linting/LintingSupportProvider'
import ExecuteCommandProvider, { MatlabLSCommands } from './providers/lspCommands/ExecuteCommandProvider'
import NavigationSupportProvider from './providers/navigation/NavigationSupportProvider'
import LifecycleNotificationHelper from './lifecycle/LifecycleNotificationHelper'
import MVM, { IMVM, MatlabMVMConnectionState } from './mvm/impl/MVM'
import FoldingSupportProvider from './providers/folding/FoldingSupportProvider'
import ClientConnection from './ClientConnection'
import PathResolver from './providers/navigation/PathResolver'
import Indexer from './indexing/Indexer'
import RenameSymbolProvider from './providers/rename/RenameSymbolProvider'
import HighlightSymbolProvider from './providers/highlighting/HighlightSymbolProvider'
import SemanticTokensProvider, { SEMANTIC_TOKEN_TYPES, SEMANTIC_TOKEN_MODIFIERS, setupSemanticTokensRefresh } from './providers/semanticTokens/SemanticTokensProvider'
import { RequestType } from './indexing/SymbolSearchService'
import { cacheAndClearProxyEnvironmentVariables } from './utils/ProxyUtils'
import MatlabDebugAdaptorServer from './debug/MatlabDebugAdaptorServer'
import { DebugServices } from './debug/DebugServices'
import MVMServer from './mvm/MVMServer'

import { stopLicensingServer } from './licensing/server'
import { setInstallPath } from './licensing/config'
import { handleInstallPathSettingChanged, handleSignInChanged, setupLicensingNotificationListenersAndUpdateClient } from './utils/LicensingUtils'
import PathSynchronizer from './lifecycle/PathSynchronizer'
import { URI } from 'vscode-uri'
import GraphicsPrewarmService from './lifecycle/GraphicsPrewarmService'
import TestingService from './providers/testing/TestingService'

import { handleDefaultEditorConfigChange, setDefaultEditorVsCode } from './utils/DefaultEditorUtils'
import FileInfoIndex from './indexing/FileInfoIndex'
import ProjectEventNotifier from './projects/ProjectEventNotifier'
import { setInitialWorkspaceFolders } from './utils/WorkspaceFolderUtils'

export async function startServer (): Promise<void> {
    cacheAndClearProxyEnvironmentVariables()

    // Create a connection for the server
    const connection = ClientConnection.getConnection()

    // Initialize Logger
    Logger.initialize(connection.console)

    // Instantiate services
    const matlabLifecycleManager = new MatlabLifecycleManager()

    const mvm = new MVM(matlabLifecycleManager, Logger);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const mvmServer = new MVMServer(mvm, NotificationService);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const matlabDebugAdaptor = new MatlabDebugAdaptorServer(mvm, new DebugServices(mvm));

    const pathResolver = new PathResolver(mvm)
    const fileInfoIndex = new FileInfoIndex()
    const indexer = new Indexer(matlabLifecycleManager, mvm, fileInfoIndex)
    const workspaceIndexer = new WorkspaceIndexer(indexer)
    const documentIndexer = new DocumentIndexer(indexer, fileInfoIndex)

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const graphicsPrewarmService = new GraphicsPrewarmService(mvm, ConfigurationManager)

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const testingService = new TestingService(matlabLifecycleManager, mvm)

    const formatSupportProvider = new FormatSupportProvider(matlabLifecycleManager, mvm)
    const foldingSupportProvider = new FoldingSupportProvider(matlabLifecycleManager, mvm)
    const lintingSupportProvider = new LintingSupportProvider(matlabLifecycleManager, mvm)
    const executeCommandProvider = new ExecuteCommandProvider(lintingSupportProvider)
    const completionSupportProvider = new CompletionSupportProvider(matlabLifecycleManager, mvm)
    const navigationSupportProvider = new NavigationSupportProvider(matlabLifecycleManager, fileInfoIndex, indexer, documentIndexer, pathResolver)
    const renameSymbolProvider = new RenameSymbolProvider(matlabLifecycleManager, documentIndexer, fileInfoIndex)
    const highlightSymbolProvider = new HighlightSymbolProvider(matlabLifecycleManager, documentIndexer, indexer, fileInfoIndex)
    const semanticTokensProvider = new SemanticTokensProvider(matlabLifecycleManager, documentIndexer, fileInfoIndex)

    const projectEventNotifier = new ProjectEventNotifier(matlabLifecycleManager)

    let pathSynchronizer: PathSynchronizer | null

    // Create basic text document manager
    const documentManager: TextDocuments<TextDocument> = new TextDocuments(TextDocument)

    let hasMatlabBeenRequested: boolean = false

    matlabLifecycleManager.eventEmitter.on('connected', () => {
        // Handle things after MATLAB® has launched

        hasMatlabBeenRequested = false
    })

    mvm.on(IMVM.Events.stateChange, (state: MatlabMVMConnectionState) => {
        if (state === MatlabMVMConnectionState.CONNECTED) {
            // Handle when the MVM has connected
            mvm.feval('matlabls.utils.startupHelper', 0, [])

            // Initiate workspace indexing
            void workspaceIndexer.indexWorkspace()

            documentManager.all().forEach(textDocument => {
                // Lint the open documents
                void lintingSupportProvider.lintDocument(textDocument)

                // Index the open document
                void documentIndexer.indexDocument(textDocument)

                void navigationSupportProvider.handleDocumentSymbol(textDocument.uri, documentManager, RequestType.DocumentSymbol)
            })
        }
    })

    // Handles an initialization request
    connection.onInitialize((params: InitializeParams) => {
        ClientCapabilitiesManager.initialize(params.capabilities)
        setInitialWorkspaceFolders(params)

        // Defines the capabilities supported by this language server
        const initResult: InitializeResult = {
            capabilities: {
                codeActionProvider: true,
                completionProvider: {
                    triggerCharacters: [
                        '.', // Struct/class properties, package names, etc.
                        '(', // Function call
                        ' ', // Command-style function call
                        ',', // Function arguments
                        '/', // File path
                        '\\' // File path
                    ]
                },
                definitionProvider: true,
                documentFormattingProvider: true,
                documentRangeFormattingProvider: true,
                executeCommandProvider: {
                    commands: Object.values(MatlabLSCommands)
                },
                foldingRangeProvider: true,
                referencesProvider: true,
                signatureHelpProvider: {
                    triggerCharacters: ['(', ',']
                },
                documentSymbolProvider: true,
                renameProvider: {
                    prepareProvider: true
                },
                documentHighlightProvider: true,
                semanticTokensProvider: {
                    legend: {
                        tokenTypes: SEMANTIC_TOKEN_TYPES,
                        tokenModifiers: SEMANTIC_TOKEN_MODIFIERS
                    },
                    full: true
                }
            }
        }

        if (ClientCapabilitiesManager.hasWorkspaceFolders()) {
            // Statically register for workspace folder change notifications. Otherwise, the
            // notification is dynamically registered, which not all clients support.
            initResult.capabilities.workspace = {
                workspaceFolders: {
                    supported: true,
                    changeNotifications: true
                }
            }
        }

        return initResult
    })

    // Handles the initialized notification
    /* eslint-disable @typescript-eslint/no-explicit-any */
    connection.onInitialized(async () => {
        ConfigurationManager.setup()

        // Add callbacks when settings change.
        ConfigurationManager.addSettingCallback('signIn', handleSignInChanged)
        ConfigurationManager.addSettingCallback('installPath', handleInstallPathSettingChanged)
        ConfigurationManager.addSettingCallback('defaultEditor', configuration => handleDefaultEditorConfigChange(configuration, mvm))

        const configuration = await ConfigurationManager.getConfiguration()

        // If "signIn" setting is checked, setup notification listeners for it.
        if (configuration.signIn) {
            await setupLicensingNotificationListenersAndUpdateClient(matlabLifecycleManager)

            // If installPath setting is not empty, update installPath in licensing config required for its workflows.
            if (configuration.installPath !== '') {
                setInstallPath(configuration.installPath)
            }
        }

        workspaceIndexer.setupCallbacks()

        if (ClientCapabilitiesManager.hasWorkspaceFolders()) {
            // If workspace folders are supported, try to synchronize the MATLAB path with the user's workspace.
            pathSynchronizer = new PathSynchronizer(matlabLifecycleManager, mvm)
            pathSynchronizer.initialize()
        }

        // Enable semantic token refresh if supported by client
        if (ClientCapabilitiesManager.hasSemanticTokensRefresh()) {
            setupSemanticTokensRefresh(connection, documentIndexer)
        }

        void startMatlabIfOnStartLaunch()

        matlabLifecycleManager.eventEmitter.on('connected', async ()=> {
            const connection = await matlabLifecycleManager.getMatlabConnection();
            // Connect to Workspace Browser
            connection?.subscribe('/MobileWSB/ServerMsg', (data) => {
                NotificationService.sendNotification(Notification.WSBServerMessage, data);
            });
            NotificationService.registerNotificationListener(Notification.WSBClientMessage, (data) => {
                connection?.publish('/MobileWSB/ClientMsg', data);
            });

            // Connect to Variable Viewer
            connection?.subscribe('/VariableViewer/ServerMsg', (data) => {
                NotificationService.sendNotification(Notification.VVServerMessage, data);
            });
            NotificationService.registerNotificationListener(Notification.VVClientMessage, (data) => {
                connection?.publish('/VariableViewer/ClientMsg', data);
            });
        });
    })

    async function startMatlabIfOnStartLaunch (): Promise<void> {
        // Launch MATLAB if it should be launched early
        const connectionTiming = (await ConfigurationManager.getConfiguration()).matlabConnectionTiming
        if (connectionTiming === ConnectionTiming.OnStart) {
            void matlabLifecycleManager.connectToMatlab().catch(reason => {
                // eslint-disable-next-line @typescript-eslint/restrict-template-expressions
                Logger.error(`MATLAB onStart connection failed: ${reason}`)
            })
        }
    }

    // Handles a shutdown request
    connection.onShutdown(async () => {
        // Shut down MATLAB
        matlabLifecycleManager.disconnectFromMatlab()

        // If licensing workflows are enabled, shutdown the licensing server too.
        if ((await ConfigurationManager.getConfiguration()).signIn) {
            stopLicensingServer();
        }
    })

    interface MatlabConnectionStatusParam {
        connectionAction: 'connect' | 'disconnect'
    }

    // Set up connection notification listeners
    NotificationService.registerNotificationListener(
        Notification.MatlabConnectionClientUpdate,
        (data: MatlabConnectionStatusParam) => {
            switch (data.connectionAction) {
                case 'connect':
                    void matlabLifecycleManager.connectToMatlab().catch(reason => {
                        // eslint-disable-next-line @typescript-eslint/restrict-template-expressions
                        Logger.error(`Connection request failed: ${reason}`)
                    })
                    break
                case 'disconnect':
                    matlabLifecycleManager.disconnectFromMatlab()
            }
        }
    )

    // Set up MATLAB startup request listener
    NotificationService.registerNotificationListener(
        Notification.MatlabRequestInstance,
        async () => { // eslint-disable-line @typescript-eslint/no-misused-promises
            if (hasMatlabBeenRequested) {
                return;
            }
            hasMatlabBeenRequested = true;
            const matlabConnection = await matlabLifecycleManager.getMatlabConnection(true);
            if (matlabConnection === null) {
                LifecycleNotificationHelper.notifyMatlabRequirement()
            }
        }
    )

    NotificationService.registerNotificationListener(
        Notification.TerminalCompletionRequest,
        async (data) => { // eslint-disable-line @typescript-eslint/no-misused-promises
            NotificationService.sendNotification(Notification.TerminalCompletionResponse, {
                requestId: data.requestId,
                result: await completionSupportProvider.getCompletions(data.code, data.offset)
            });
        }
    )

    // Notification service to recieve VS Code executable path during in-session config changes and trigger updating MATLAB settings
    NotificationService.registerNotificationListener(
        Notification.EditorExecutablePath,
        async (data) => {
            const configuration = await ConfigurationManager.getConfiguration()
            await setDefaultEditorVsCode(configuration, mvm, data)
        }
    )

    // Handles files opened
    documentManager.onDidOpen(params => {
        reportFileOpened(params.document)
        void lintingSupportProvider.lintDocument(params.document)
        void documentIndexer.indexDocument(params.document)
        
        void navigationSupportProvider.handleDocumentSymbol(params.document.uri, documentManager, RequestType.DocumentSymbol)
    })

    documentManager.onDidClose(params => {
        lintingSupportProvider.clearDiagnosticsForDocument(params.document)
    })

    // Handles files saved
    documentManager.onDidSave(params => {
        // Trigger any post-save operations
        if (mvm.isReady()) {
            const filePath = URI.parse(params.document.uri).fsPath
            void mvm.feval('matlabls.utils.saveHelper', 0, [filePath])
        }

        void lintingSupportProvider.lintDocument(params.document)
    })

    // Handles changes to the text document
    documentManager.onDidChangeContent(params => {
        if (matlabLifecycleManager.isMatlabConnected()) {
            // Only want to lint on content changes when linting is being backed by MATLAB
            lintingSupportProvider.queueLintingForDocument(params.document)
            documentIndexer.queueIndexingForDocument(params.document)
        }
    })

    // Handle execute command requests
    connection.onExecuteCommand(params => {
        void executeCommandProvider.handleExecuteCommand(params, documentManager)
    })

    /** -------------------- COMPLETION SUPPORT -------------------- **/
    connection.onCompletion(async params => {
        // Gather a list of possible completions to be displayed by the IDE
        return await completionSupportProvider.handleCompletionRequest(params, documentManager)
    })

    connection.onSignatureHelp(async params => {
        // Gather a list of possible function signatures to be displayed by the IDE
        return await completionSupportProvider.handleSignatureHelpRequest(params, documentManager)
    })

    /** -------------------- FOLDING SUPPORT -------------------- **/
    connection.onFoldingRanges(async params => {
        // Retrieve the folding ranges
        // If there are valid folding ranges, hand them back to the IDE
        // Else, return null, so the IDE falls back to indent-based folding
        return await foldingSupportProvider.handleFoldingRangeRequest(params, documentManager)
    })

    /** -------------------- FORMATTING SUPPORT -------------------- **/
    connection.onDocumentFormatting(async params => {
        // Gather a set of document edits required for formatting, which the IDE will execute
        return await formatSupportProvider.handleDocumentFormatRequest(params, documentManager)
    })

    connection.onDocumentRangeFormatting(async params => {
        return await formatSupportProvider.handleDocumentRangeFormatRequest(params, documentManager)
    })

    /** --------------------  LINTING SUPPORT   -------------------- **/
    connection.onCodeAction(params => {
        // Retrieve a list of possible code actions to be displayed by the IDE
        return lintingSupportProvider.handleCodeActionRequest(params)
    })

    /** --------------------  NAVIGATION SUPPORT   -------------------- **/
    connection.onDefinition(async params => {
        return await navigationSupportProvider.handleDefOrRefRequest(params, documentManager, RequestType.Definition)
    })

    connection.onReferences(async params => {
        return await navigationSupportProvider.handleDefOrRefRequest(params, documentManager, RequestType.References)
    })

    connection.onDocumentSymbol(async params => {
        return await navigationSupportProvider.handleDocumentSymbol(params.textDocument.uri, documentManager, RequestType.DocumentSymbol)
    })

    // Start listening to open/change/close text document events
    documentManager.listen(connection)

    /** --------------------  RENAME SUPPORT   -------------------- **/
    connection.onPrepareRename(async params => {
        return await renameSymbolProvider.prepareRename(params, documentManager)
    })

    connection.onRenameRequest(async params => {
        return await renameSymbolProvider.handleRenameRequest(params, documentManager)
    })

    /** -------------- VARIABLE HIGHLIGHTING SUPPORT --------------- **/
    connection.onDocumentHighlight(async params => {
        return await highlightSymbolProvider.handleDocumentHighlightRequest(params, documentManager)
    })

    /** -------------- SEMANTIC TOKENS SUPPORT --------------- **/
    connection.onRequest(SemanticTokensRequest.method, async (params: SemanticTokensParams) => {
        return await semanticTokensProvider.handleSemanticTokensRequest(params, documentManager)
    })
}

/** -------------------- Helper Functions -------------------- **/
function reportFileOpened (document: TextDocument): void {
    const roughSize = Math.ceil(document.getText().length / 1024) // in KB
    reportTelemetryAction(Actions.OpenFile, roughSize.toString())
}

