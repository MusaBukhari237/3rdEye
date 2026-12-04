# Security

Please report security problems privately: use **Security → Report a vulnerability** on this repository. Don't open a public issue for them.

Say what you did, what happened and which version you run. Only the latest release gets fixes.

## What to know when you run it

- One person, one password. There are no separate user accounts.
- Over plain `http://` your password and data can be read on the way. Use HTTPS or a VPN outside your home network.
- Email accounts are read only. Their passwords and your API keys are stored encrypted, with the key in the data folder next to them. That protects a copied database, not a copied data folder.
