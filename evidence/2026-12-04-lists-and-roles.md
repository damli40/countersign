# Any claim, and two keys: live on Sepolia, 4 Dec 2026

> Layout changed later on 4 December: dealers moved to `dealers.midacontext.eth` and the everyday key lost its roles on the top registry. The limits at the bottom of this file about that key are out of date. See [2026-12-04-hardening.md](2026-12-04-hardening.md).

## A second claim list
The check asks one question of any list: does a live name under it resolve to this address? A list is an ENS name
with its own ENSv2 registry. The brand's dealers are in `midacontext.eth`. A second list, `repair.midacontext.eth`
("authorized repair partner"), was added with `node ens/setup.mjs list repair`.

| Step | Transaction |
|---|---|
| Deploy the registry for repair.midacontext.eth (`0xebCbBE786186683145113DeCb5a1d3B76763b103`) | [tx](https://sepolia.etherscan.io/tx/0x499f851d5a2db73011806ba0887eb326e32ff468f54a19df216febeb1b99aa0b) |
| Register repair.midacontext.eth in the brand's registry, pointing at it | [tx](https://sepolia.etherscan.io/tx/0xe07e7ab375f23c191fa72d329edcf9d4636621c432d71684f825a3a080bbe8e2) |
| Issue fixwell.repair.midacontext.eth -> `0x289e0eC50A23c41e46DB3f4C420DFD128Bca77eD` (signed by the everyday key) | [tx](https://sepolia.etherscan.io/tx/0x1b0dee2e1d1778ca2e2cccfd1deeaad66c2948a416b869308d355f57e58d2520) |

Checks run with `node ens/check.mjs <address> [list]`:
- Fixwell against repair.midacontext.eth: listed (exit 0).
- Fixwell against midacontext.eth (dealers): refused (exit 1). A repair partner is not a dealer.
- Lantern against repair.midacontext.eth: refused (exit 1). A dealer is not a repair partner.
- Lantern against midacontext.eth: listed, as before.

What this covers: claims of the form "X is on the issuer's list". It does not cover claims that need a number or a
judgement, such as a star rating.

## Two keys
The admin key (`0x157D4D61949993Df1aCb2106730e4437BCF38f66`) holds every role. An everyday key
(`0x62E4287cd2EC4033226eed16e024609c46422404`) was granted only `ROLE_REGISTRAR` and `ROLE_UNREGISTER` on each
list's registry, and `ROLE_SET_ADDR` on the resolver.

| Step | Transaction |
|---|---|
| Grant issue + revoke on midacontext.eth | [tx](https://sepolia.etherscan.io/tx/0x33102ec7515a764462f45c3180ad526ae89d771ec2f18c568627bd43a9ad8b3d) |
| Grant set-address on the resolver | [tx](https://sepolia.etherscan.io/tx/0xcf91b9b0ab7669c0726614d1c852fbf2c8560d580948f8a894f044bf01931a79) |
| Grant issue + revoke on repair.midacontext.eth | [tx](https://sepolia.etherscan.io/tx/0x64cefd793fd2abab33caee7bbb7647299928608718af144b86028d430f2f2e0f) |

Denied, as intended: the everyday key called `grantRootRoles` to give itself more rights
(`node ens/setup.mjs grant-ops --as ops`). The call reverted with error `0xd1a3b355` and no transaction was sent.

Limits, stated plainly:
- The admin key here is a single test key, not a multisig. Roles belong to addresses, so a Safe can hold them; that is not deployed.
- The everyday key's set-address right covers the whole resolver, so it could change the address record of any name
  that uses this resolver, including the brand's own. Narrowing it to dealer names is not done.
- The everyday key can register a name that carries its own registry, which would create a new list.
