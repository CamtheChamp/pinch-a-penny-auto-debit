import {
  CARD_PLACEHOLDER,
  CVV_PLACEHOLDER,
  EXPIRY_PLACEHOLDER,
  luhnValid,
  redactCardData,
} from '../lib/card-redaction'

// Only published test card numbers are used here: never real card data.
const VISA = '4111111111111111'
const AMEX = '378282246310005'

describe('luhnValid', () => {
  it('accepts valid test cards', () => {
    expect(luhnValid(VISA)).toBe(true)
    expect(luhnValid(AMEX)).toBe(true)
  })
  it('rejects a near miss and non-digits', () => {
    expect(luhnValid('4111111111111112')).toBe(false)
    expect(luhnValid('4111-1111')).toBe(false)
  })
})

describe('redactCardData', () => {
  it('redacts an unbroken card number', () => {
    const r = redactCardData(`card ${VISA} thanks`)
    expect(r.text).toBe(`card ${CARD_PLACEHOLDER} thanks`)
    expect(r.redactions).toEqual(['card_number'])
  })

  it('redacts dashed and spaced 4-4-4-4 card numbers', () => {
    expect(redactCardData('4111-1111-1111-1111').text).toBe(CARD_PLACEHOLDER)
    expect(redactCardData('4111 1111 1111 1111').text).toBe(CARD_PLACEHOLDER)
  })

  it('redacts Amex 4-6-5 layout', () => {
    expect(redactCardData('3782 822463 10005').text).toBe(CARD_PLACEHOLDER)
  })

  it('redacts the card, expiry and CVV in the layout staff actually used', () => {
    const note = `Breaker keeps tripping.\n\n\n4111-1111-1111-1111\nx06/29  cvv050`
    const r = redactCardData(note)
    expect(r.text).toBe(
      `Breaker keeps tripping.\n\n\n${CARD_PLACEHOLDER}\n${EXPIRY_PLACEHOLDER}  ${CVV_PLACEHOLDER}`,
    )
    expect(r.redactions.sort()).toEqual(['card_number', 'cvv', 'expiry'])
  })

  it('handles "exp 12/2028" and "CVV: 1234"', () => {
    const r = redactCardData(`${VISA} exp 12/2028 CVV: 1234`)
    expect(r.text).toBe(`${CARD_PLACEHOLDER} ${EXPIRY_PLACEHOLDER} ${CVV_PLACEHOLDER}`)
  })

  it('leaves Luhn-invalid digit runs alone', () => {
    const text = 'order 4111111111111112 placed'
    expect(redactCardData(text)).toEqual({ text, redactions: [] })
  })

  it('never stitches neighbouring phone numbers into a card', () => {
    const text = '(407) 383-9071\nHome Phone(407) 365-4222\n407-276-0641 4074887293 813-505-9449'
    expect(redactCardData(text)).toEqual({ text, redactions: [] })
  })

  it('leaves ordinary dates alone, with or without a card nearby', () => {
    const text = '12/04/26- Install new white LED bulb. Call 11/25.'
    expect(redactCardData(text)).toEqual({ text, redactions: [] })
    const withCard = redactCardData(`${VISA} visit 12/04/26`)
    expect(withCard.text).toBe(`${CARD_PLACEHOLDER} visit 12/04/26`)
  })

  it('does not redact an MM/YY far from any card number', () => {
    const text = `${VISA}${' filler'.repeat(20)} 06/29`
    expect(redactCardData(text).text.endsWith(' 06/29')).toBe(true)
  })

  it('redacts multiple cards in one text', () => {
    const r = redactCardData(`a ${VISA} b ${AMEX} c`)
    expect(r.text).toBe(`a ${CARD_PLACEHOLDER} b ${CARD_PLACEHOLDER} c`)
    expect(r.redactions).toEqual(['card_number', 'card_number'])
  })

  it('passes through empty and null input', () => {
    expect(redactCardData('')).toEqual({ text: '', redactions: [] })
    expect(redactCardData(null)).toEqual({ text: '', redactions: [] })
  })

  it('never redacts Asana ids, even Luhn-valid ones or inside asset links', () => {
    // 1220864981066842 style ids start with 1; build a Luhn-valid one to prove
    // the first-digit rule (not luck) is what protects them.
    let gid = ''
    for (let d = 0; d < 10 && !luhnValid(gid); d++) gid = `122086498106684${d}`
    expect(luhnValid(gid)).toBe(true)
    const text = `see https://app.asana.com/app/asana/-/get_asset?asset_id=${gid}\nand task ${gid}`
    expect(redactCardData(text)).toEqual({ text, redactions: [] })
  })

  it('does not treat a card-like number inside a URL as a card', () => {
    const text = `https://example.com/orders/${VISA}/view?id=${VISA}`
    expect(redactCardData(text)).toEqual({ text, redactions: [] })
  })

  it('leaves dollar amounts, PO numbers and gate codes alone', () => {
    const text = 'GATE CODE: 34756\nTotal $6370.47\n34446740 JXIQ 400KBTU\nPO 1220199945711887'
    expect(redactCardData(text)).toEqual({ text, redactions: [] })
  })
})
