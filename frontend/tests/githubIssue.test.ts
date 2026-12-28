import { test } from 'node:test'
import assert from 'node:assert/strict'
import { branchName, matchesIssue, proposedRepo } from '../app/utils/githubIssue.ts'

const task = { github: { number: 142, url: '', repo: 'Acme/site', state_by: null } }

test('an issue is found by its number, with or without the repository', () => {
  for (const q of ['142', '#142', '#14', ' #142 ', 'site#142', 'acme/site#142']) assert.equal(matchesIssue(task, q), true, q)
  for (const q of ['42', '#1420', 'api#142', 'site', 'menu', '#', '']) assert.equal(matchesIssue(task, q), false, q)
  assert.equal(matchesIssue({}, '142'), false)
})

test('an issue is only proposed to someone who can create it, in the repository of the board', () => {
  const repos = [{ repo_id: 1, imported: true, new_tasks: false }, { repo_id: 2, imported: true, new_tasks: true }]
  assert.equal(proposedRepo(repos, { broken: false }), 2)
  for (const account of [undefined, null, { broken: true }]) assert.equal(proposedRepo(repos, account), null)
  assert.equal(proposedRepo([repos[0]!], { broken: false }), null)
  assert.equal(proposedRepo([{ repo_id: 2, imported: false, new_tasks: true }], { broken: false }), null)
})

test('a branch name is readable and safe for git', () => {
  assert.equal(branchName(142, 'Le menu reste ouvert, même après un clic !'), '142-le-menu-reste-ouvert-meme-apres-un-clic')
  assert.equal(branchName(7, 'Cœur : ../~^:?*[ \\ @{'), '7-coeur')
  assert.equal(branchName(7, '日本語'), 'issue-7')
  const long = branchName(9, 'mot '.repeat(40))
  assert.ok(long.length <= 52 && long.endsWith('-mot'), long)
  assert.equal(branchName(9, 'a'.repeat(80)), `9-${'a'.repeat(50)}`)
})
