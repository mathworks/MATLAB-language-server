classdef VariableViewerService < handle
    % Pub/sub service for Variable Viewer communication with the VS Code extension.

    % Copyright 2026 The MathWorks, Inc.

    properties (Constant, Access = private)
        ClientChannel = '/VariableViewer/ClientMsg'
        ServerChannel = '/VariableViewer/ServerMsg'
        % Largest copy slice MATLAB will build. The extension's copy planner computes slice sizes at
        % run time and asks for far less; this is a backstop against a planning bug, because a slice
        % large enough would make MATLAB hang rather than just fail the copy
        MaxCopyBlockCells = 200000
        % The running copy's snapshot of its variable. A handle, so every message shares the one store
        CopySnapshotStore = matlabls.variableviewer.CopySnapshot()
    end

    methods (Static)
        function setupListeners ()
            matlabls.internal.CommunicationManager.subscribe( ...
                matlabls.variableviewer.VariableViewerService.ClientChannel, ...
                @matlabls.variableviewer.VariableViewerService.handleClientMessage);
        end
    end

    methods (Static, Hidden)
        function handleClientMessage (msg)
            % Copy slices carry a copy ID and report their own errors, so a failure goes to the copy
            % that asked for it and never to the grid's error banner
            if strcmp(msg.type, 'QueryCopyBlock')
                response = matlabls.variableviewer.VariableViewerService.buildCopyBlockResponse(msg);
                matlabls.internal.CommunicationManager.publish( ...
                    matlabls.variableviewer.VariableViewerService.ServerChannel, response);
                return
            end
            if strcmp(msg.type, 'ReleaseCopy')
                store = matlabls.variableviewer.VariableViewerService.CopySnapshotStore;
                store.release(msg.copyId);
                return
            end

            try
                % The page size comes with each request from the extension's grid config
                switch msg.type
                    case 'QueryVariable'
                        response = matlabls.variableviewer.getVariablePage(msg.varName, 1, 1, msg.pageRows, msg.pageCols);
                    case 'QueryPage'
                        response = matlabls.variableviewer.getVariablePage(msg.varName, msg.startRow, msg.startCol, msg.pageRows, msg.pageCols);
                end
                response = matlabls.variableviewer.VariableViewerService.buildResponse(response, msg.varName);
                matlabls.internal.CommunicationManager.publish( ...
                    matlabls.variableviewer.VariableViewerService.ServerChannel, response);
            catch ME
                errorResponse.type = "Error";
                errorResponse.varName = string(msg.varName);
                errorResponse.requestType = string(msg.type);
                errorResponse.message = string(ME.message);
                matlabls.internal.CommunicationManager.publish( ...
                    matlabls.variableviewer.VariableViewerService.ServerChannel, errorResponse);
            end
        end

        function response = buildCopyBlockResponse (msg)
            % Kept separate from publishing so it can be called on its own
            try
                if msg.numRows * msg.numCols > matlabls.variableviewer.VariableViewerService.MaxCopyBlockCells
                    error('VariableViewer:CopyBlockTooLarge', 'Copy slice is larger than allowed.');
                end
                % The first slice of a copy takes the snapshot; every later slice reads from it, so
                % the copy delivers the variable as it was when the copy started
                store = matlabls.variableviewer.VariableViewerService.CopySnapshotStore;
                if ~store.isFor(msg.copyId)
                    store.take(msg.copyId, msg.varName, "base");
                end
                page = matlabls.variableviewer.getVariablePage(store.VarName, msg.startRow, msg.startCol, msg.numRows, msg.numCols, store);
                % No cells means the variable is empty or no longer shown as a grid, so the copy can't continue
                if ~isfield(page, 'cells') || ~isfield(page.cells, 'data')
                    error('VariableViewer:CopyBlockUnavailable', '%s is no longer shown as a grid.', msg.varName);
                end
                response.type = "CopyBlockResponse";
                response.varName = string(msg.varName);
                response.copyId = msg.copyId;
                response.startRow = page.cells.startRow;
                response.startCol = page.cells.startCol;
                % Same JSON shape as grid pages, including for a single row or a single column
                response.data = matlabls.variableviewer.VariableViewerService.ensureNestedCellArray(page.cells.data);
            catch ME
                response = struct('type', "CopyBlockError", 'varName', string(msg.varName), ...
                    'copyId', msg.copyId, 'message', string(ME.message));
            end
        end
    end

    methods (Static, Access = private)
        function response = buildResponse (response, varName)
            response.type = "VariableResponse";
            response.varName = string(varName);

            % Normalize metadata.size to always serialize as an array
            response.metadata.size = num2cell(response.metadata.size);

            % Normalize labels to always serialize as arrays
            if isfield(response, 'columns') && isfield(response.columns, 'labels')
                response.columns.labels = matlabls.variableviewer.VariableViewerService.ensureCellArray(response.columns.labels);
            end
            if isfield(response, 'rows') && isfield(response.rows, 'labels')
                response.rows.labels = matlabls.variableviewer.VariableViewerService.ensureCellArray(response.rows.labels);
            end

            % Normalize cells.data to always serialize as nested array
            if isfield(response, 'cells') && isfield(response.cells, 'data')
                response.cells.data = matlabls.variableviewer.VariableViewerService.ensureNestedCellArray(response.cells.data);
            end
        end

        function out = ensureCellArray (structArray)
            % Wrap struct array in a cell array so single-element arrays serialize as [{}] not {}
            if isstruct(structArray)
                out = num2cell(structArray);
            else
                out = structArray;
            end
        end

        function out = ensureNestedCellArray (data)
            % Ensure string matrix serializes as [["a","b"],["c","d"]] not ["a","b"]
            if isstring(data)
                nRows = size(data, 1);
                out = cell(nRows, 1);
                for r = 1:nRows
                    out{r} = cellstr(data(r, :));
                end
            else
                out = data;
            end
        end
    end
end
