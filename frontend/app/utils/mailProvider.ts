export interface MailProvider { id: 'google' | 'apple' | 'fastmail' | 'microsoft'; host: string; help?: string; blocked?: boolean }

const PROVIDERS: (MailProvider & { domains: string[]; hosts: RegExp })[] = [
  { id: 'google', host: 'imap.gmail.com', help: 'https://support.google.com/accounts/answer/185833', domains: ['gmail.com', 'googlemail.com'], hosts: /(^|\.)(gmail|googlemail)\.com$/ },
  { id: 'apple', host: 'imap.mail.me.com', help: 'https://support.apple.com/102654', domains: ['icloud.com', 'me.com', 'mac.com'], hosts: /(^|\.)mail\.me\.com$/ },
  { id: 'fastmail', host: 'imap.fastmail.com', domains: ['fastmail.com', 'fastmail.fm'], hosts: /(^|\.)fastmail\.com$/ },
  // Microsoft n'accepte plus l'IMAP avec un mot de passe, seulement OAuth.
  { id: 'microsoft', host: 'outlook.office365.com', blocked: true, domains: ['outlook.com', 'outlook.fr', 'hotmail.com', 'hotmail.fr', 'live.com', 'live.fr', 'msn.com'], hosts: /(^|\.)(office365|outlook)\.com$/ },
]

/** Fournisseur reconnu d'après le serveur, sinon d'après l'adresse (un domaine à soi peut être chez Google ou Microsoft). */
export function mailProvider(address: string, host: string): MailProvider | undefined {
  const domain = address.split('@')[1]?.trim().toLowerCase() ?? ''
  const server = host.trim().toLowerCase()
  return PROVIDERS.find((p) => p.hosts.test(server)) ?? PROVIDERS.find((p) => p.domains.includes(domain))
}
