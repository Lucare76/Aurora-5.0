import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { sprint5UserAId } from './fixtures/supabase-accounting-fixture'

const url = process.env.SUPABASE_TEST_URL
const key = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY
const describeIntegration = url && key ? describe : describe.skip

describeIntegration('Automatic Aurora income', () => {
  it('skips an existing manual INPS credit and creates the next month exactly once', async () => {
    const db = createClient(url!, key!, { auth: { persistSession: false } })
    const accountId = randomUUID()
    const beneficiaryId = randomUUID()
    const ruleId = randomUUID()
    const userId = sprint5UserAId
    const check = (res: { error: unknown }) => expect(res.error).toBeNull()

    try {
      check(await db.from('accounts').insert({ id: accountId, user_id: userId, name: 'Recurring test', type: 'savings', balance: 123, currency: 'EUR' }))
      check(await db.from('dependent_beneficiaries').insert({ id: beneficiaryId, user_id: userId, name: 'Recurring test ' + beneficiaryId }))
      check(await db.from('account_purpose_links').insert({ user_id: userId, account_id: accountId, beneficiary_id: beneficiaryId, purpose: 'DEPENDENT_AURORA' }))
      check(await db.from('transactions').insert({ user_id: userId, account_id: accountId, type: 'income', amount: 123, description: 'INPS', date: '2027-01-03' }))
      check(await db.from('recurring_rules').insert({
        id: ruleId, user_id: userId, account_id: accountId, type: 'income', amount: 123,
        description: 'INPS', frequency: 'monthly', start_date: '2027-01-01',
        next_due_date: '2027-01-01', auto_create: true, is_active: true,
      }))
      const process = (due: string, next: string, today: string) => db.rpc('process_due_recurring_rule', {
        p_rule_id: ruleId, p_expected_due: due, p_next_due: next, p_today: today,
      })
      const january = await process('2027-01-01', '2027-02-01', '2027-01-04')
      check(january)
      expect(january.data).toBe(false)

      const february = await Promise.all([
        process('2027-02-01', '2027-03-01', '2027-02-01'),
        process('2027-02-01', '2027-03-01', '2027-02-01'),
      ])
      february.forEach(check)
      expect(february.filter((result) => result.data === true)).toHaveLength(1)
      const movements = await db.from('transactions').select('date,amount').eq('account_id', accountId).order('date')
      check(movements)
      expect(movements.data).toEqual([{ date: '2027-01-03', amount: 123 }, { date: '2027-02-01', amount: 123 }])
      const account = await db.from('accounts').select('balance').eq('id', accountId).single()
      check(account)
      expect(Number(account.data?.balance)).toBe(246)
      const rule = await db.from('recurring_rules').select('next_due_date').eq('id', ruleId).single()
      check(rule)
      expect(rule.data?.next_due_date).toBe('2027-03-01')
    } finally {
      await db.from('accounts').delete().eq('id', accountId)
      await db.from('dependent_beneficiaries').delete().eq('id', beneficiaryId)
    }
  })
})
