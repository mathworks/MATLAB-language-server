// Copyright 2026 The MathWorks, Inc.

import assert from 'assert'
import sinon from 'sinon'
import { TextDocuments, TextEdit } from 'vscode-languageserver'
import { TextDocument } from 'vscode-languageserver-textdocument'
import MatlabLifecycleManager from '../../../src/lifecycle/MatlabLifecycleManager'
import CompletionSupportProvider from '../../../src/providers/completion/CompletionSupportProvider'
import getMockMvm from '../../mocks/Mvm.mock'

describe('CompletionSupportProvider', () => {
    const uri = 'file:///test.m'

    function makeProvider (completion: string, left: number, right: number): CompletionSupportProvider {
        const mvm = getMockMvm()
        mvm.isReady.returns(true)
        mvm.feval.resolves({
            result: [{
                signatures: {
                    inputArguments: {
                        bounds: { left, right },
                        widgetData: { choices: { completion, matchType: 'literal' } }
                    }
                }
            }]
        })
        return new CompletionSupportProvider(new MatlabLifecycleManager(), mvm)
    }

    async function editorEdit (code: string, completion: string, cursor: number, left: number, right: number): Promise<TextEdit | undefined> {
        const document = TextDocument.create(uri, 'matlab', 1, code)
        const documents = new TextDocuments(TextDocument)
        sinon.stub(documents, 'get').withArgs(uri).returns(document)
        const items = await makeProvider(completion, left, right).handleCompletionRequest({
            textDocument: { uri },
            position: document.positionAt(cursor)
        }, documents)
        const edit = items.items[0].textEdit
        if (edit != null) {
            assert.ok(TextEdit.is(edit))
        }
        return edit
    }

    for (const quote of ['"', "'"]) {
        it(`replaces the existing closing ${quote} in an editor completion`, async () => {
            const code = `plot(x, y, ${quote}Col${quote})`
            const edit = await editorEdit(code, `${quote}Color${quote}`, 15, 11, 16)

            assert.ok(edit)
            const document = TextDocument.create(uri, 'matlab', 1, code)
            assert.strictEqual(TextDocument.applyEdits(document, [edit]), `plot(x, y, ${quote}Color${quote})`)
        })
    }

    it('leaves an unfinished quote to the default completion insertion', async () => {
        const edit = await editorEdit('plot(x, y, "Col)', '"Color"', 15, 11, 15)
        assert.strictEqual(edit, undefined)
    })
})
