/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/meme_drops.json`.
 */
export type MemeDrops = {
  "address": "2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd",
  "metadata": {
    "name": "memeDrops",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Meme Drops: token gifts addressed to a social account, with a keep-and-pass-forward split"
  },
  "instructions": [
    {
      "name": "initialize",
      "discriminator": [
        175,
        175,
        109,
        31,
        13,
        152,
        155,
        237
      ],
      "accounts": [],
      "args": []
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "customError",
      "msg": "Custom error message"
    }
  ],
  "constants": [
    {
      "name": "seed",
      "type": "string",
      "value": "\"anchor\""
    }
  ]
};
