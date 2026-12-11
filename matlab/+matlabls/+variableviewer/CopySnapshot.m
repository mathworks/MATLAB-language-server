classdef CopySnapshot < handle
    % The variable a sliced copy reads from. It is taken when the copy's first slice is requested and
    % kept until the copy ends, so changing, clearing or renaming the variable while the copy runs
    % doesn't change what is copied. MATLAB shares the memory with the original variable until one of
    % them changes, so a snapshot costs extra memory only if the variable is changed during the copy.
    %
    % Only one copy runs at a time, so one snapshot is enough. A new copy replaces it.

    % Copyright 2026 The MathWorks, Inc.

    properties (SetAccess = private)
        % The copy the snapshot belongs to; empty when there is none
        CopyId = []
        % The variable's name when the copy started; pages are formatted under this name
        VarName (1,1) string = ""
        Value = []
    end

    properties (Access = private)
        % Built only when the R2027a page pipeline asks for it, so older releases never need the class
        PipelineWorkspace = []
    end

    methods
        function take (obj, copyId, varName, workspace)
            % The name comes from the extension; checking it keeps anything but a variable name out
            % of evalin
            if ~isvarname(varName)
                error('VariableViewer:InvalidVariableName', '"%s" is not a valid variable name.', varName);
            end
            obj.Value = evalin(workspace, varName);
            obj.CopyId = copyId;
            obj.VarName = string(varName);
            obj.PipelineWorkspace = [];
        end

        function tf = isFor (obj, copyId)
            tf = isequal(obj.CopyId, copyId);
        end

        function release (obj, copyId)
            % A release for an older copy arrives after a newer copy took its snapshot; that one is kept
            if ~obj.isFor(copyId)
                return
            end
            obj.CopyId = [];
            obj.VarName = "";
            obj.Value = [];
            obj.PipelineWorkspace = [];
        end

        function ws = pipelineWorkspace (obj)
            % A private workspace holding only the snapshot, under the variable's own name, so the
            % pipeline formats it exactly as it formats the grid's pages
            if isempty(obj.PipelineWorkspace)
                obj.PipelineWorkspace = matlab.lang.internal.Workspace;
                assignVariable(obj.PipelineWorkspace, obj.VarName, obj.Value);
            end
            ws = obj.PipelineWorkspace;
        end
    end
end
