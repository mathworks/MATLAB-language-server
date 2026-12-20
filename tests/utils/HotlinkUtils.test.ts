// Copyright 2026 The MathWorks, Inc.

import assert from 'assert'
import { stripHotlinkMarkup } from '../../src/utils/HotlinkUtils'

describe('HotlinkUtils', () => {
    describe('#stripHotlinkMarkup', () => {
        it('should remove bold and link markup from table display', () => {
            const text = [
                'model: 2x2 <a href="matlab:helpPopup(\'table\')" style="font-weight:bold">table</a> =',
                '',
                '    <strong>Area</strong>    <strong>Eccentricity</strong>',
                '    <strong>____</strong>    <strong>____________</strong>'
            ].join('\n')

            const expected = [
                'model: 2x2 table =',
                '',
                '    Area    Eccentricity',
                '    ____    ____________'
            ].join('\n')

            assert.strictEqual(stripHotlinkMarkup(text), expected)
        })

        it('should keep angle-bracket values that are not markup', () => {
            const text = '    <missing>    <undefined>    a < b    <NaT>'
            assert.strictEqual(stripHotlinkMarkup(text), text)
        })
    })
})
