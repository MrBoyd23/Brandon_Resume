# Ansible playbooks

Homelab maintenance playbooks. The Ansible page on the site lists the files in `playbooks/` straight from GitHub `main`, so everything here is public.

## Setup

```bash
cd scripts/Ansible          # ansible.cfg is picked up from this directory
cp inventory.ini.example inventory.ini   # gitignored; put real hosts here
ansible-playbook -i inventory.ini playbooks/get_hostname.yml
```

Needs `ansible-core` 2.13 or newer. SSH host keys are checked, so each host must be in `known_hosts`. Add `-K` for playbooks that use `become`.

## Service playbooks

```bash
ansible-playbook -i inventory.ini -K playbooks/vm_services/service_check.yml -e target_host=mastermint
ansible-playbook -i inventory.ini -K playbooks/vm_services/service_restart.yml -e target_host=mastermint
```

- `target_host` is one of `mastermint`, `mintapps`, `mintdns`, `mrmint`, `proxmox`. It must match an inventory host or group and a file in `playbooks/vm_services/host_vars/` exactly. If nothing in the inventory matches, Ansible skips the play.
- `service_check` also **starts** managed services that are not running.
- `service_restart` skips `ssh`, `dbus`, `systemd-logind`, `systemd-journald` and `NetworkManager` unless you add `-e include_critical=true`.

## Playbooks that change systems

| Playbook | Change |
|---|---|
| `vm_services/service_check.yml` | Starts stopped services |
| `vm_services/service_restart.yml` | Restarts services |
| `python_update.yml` | Distribution upgrade with autoremove |
| `postfix_install.yml` | Installs Postfix and replaces `main.cf` |
| `unhealthy_dock.yml` | Restarts unhealthy containers |
| `swap_clear.yml` | Runs the host's swap-clear script |
| `git_push.yml` | Runs the host's auto-commit script |
| `check_updates.yml` | Refreshes the apt cache |

The others only read and report.

## Postfix

`postfix_install.yml` targets `MintApps` and reads `smtp_relay_host`, `smtp_relay_port`, `mail_hostname` and `mail_domain` from an Ansible Vault file at `.secrets/secret_vars.yml` (gitignored; run with `--ask-vault-pass`). Relay credentials are not managed here: create `/etc/postfix/sasl_passwd` on the host and run `postmap` on it first.

## TLS expiry

```bash
ansible-playbook playbooks/ssl_cert_check.yml -e '{"check_endpoints": ["example.com:443"]}'
```
