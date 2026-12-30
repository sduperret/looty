import { test } from 'node:test'
import assert from 'node:assert/strict'
import { branchName, matchesIssue, proposedRepo, repoFrom } from '../app/utils/githubIssue.ts'

const task = { github: { number: 142, url: '', repo: 'Acme/site', state_by: null, followed: false, state: 'open' as const } }

test('an issue is found by its number, with or without the repository', () => {
  for (const q of ['142', '#142', '#14', ' #142 ', 'site#142', 'acme/site#142']) assert.equal(matchesIssue(task, q), true, q)
  for (const q of ['42', '#1420', 'api#142', 'site', 'menu', '#', '']) assert.equal(matchesIssue(task, q), false, q)
  assert.equal(matchesIssue({}, '142'), false)
})

test('an issue is only proposed to someone who can create it, in the repository of the board', () => {
  const repos = [{ repo_id: 1, imported: true, new_tasks: false, followed: false }, { repo_id: 2, imported: true, new_tasks: true, followed: false }]
  assert.equal(proposedRepo(repos, { broken: false }), 2)
  for (const account of [undefined, null, { broken: true }]) assert.equal(proposedRepo(repos, account), null)
  assert.equal(proposedRepo([repos[0]!], { broken: false }), null)
  assert.equal(proposedRepo([{ repo_id: 2, imported: false, new_tasks: true, followed: false }], { broken: false }), null)
  const followed = [{ repo_id: 3, imported: true, new_tasks: true, followed: true }]
  assert.equal(proposedRepo(followed, { broken: false }), null)
  assert.equal(proposedRepo(followed, { broken: false, public_token: true }), 3)
})

test('a repository is recognized by its name or by the address of one of its pages', () => {
  for (const s of ['acme/site', ' https://github.com/acme/site ', 'https://github.com/acme/site/issues?q=is%3Aopen', 'github.com/acme/site/issues/12#issuecomment-1', 'https://github.com/acme/site.git']) assert.equal(repoFrom(s), 'acme/site', s)
  for (const s of ['', 'acme', 'acme/', 'https://gitlab.com/acme/site', 'a b/c', 'https://github.com/acme']) assert.equal(repoFrom(s), '', s)
})

test('a branch name is readable and safe for git', () => {
  assert.equal(branchName(142, 'Le menu reste ouvert, même après un clic !'), '142-le-menu-reste-ouvert-meme-apres-un-clic')
  assert.equal(branchName(7, 'Cœur : ../~^:?*[ \\ @{'), '7-coeur')
  assert.equal(branchName(7, '日本語'), 'issue-7')
  const long = branchName(9, 'mot '.repeat(40))
  assert.ok(long.length <= 52 && long.endsWith('-mot'), long)
  assert.equal(branchName(9, 'a'.repeat(80)), `9-${'a'.repeat(50)}`)
})
