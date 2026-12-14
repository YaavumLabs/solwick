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
      "name": "claim",
      "docs": [
        "Pays one slot's whole share to the recipient."
      ],
      "discriminator": [
        62,
        198,
        214,
        193,
        213,
        159,
        108,
        210
      ],
      "accounts": [
        {
          "name": "payer",
          "docs": [
            "Pays network fees and the recipient's token account if it does not exist yet."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "recipient",
          "signer": true
        },
        {
          "name": "approver",
          "signer": true,
          "relations": [
            "drop"
          ]
        },
        {
          "name": "mint",
          "relations": [
            "drop"
          ]
        },
        {
          "name": "drop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  114,
                  111,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "drop.drop_id",
                "account": "memeDrop"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "drop"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "recipientToken",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "recipient"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "slot",
          "type": "u8"
        }
      ]
    },
    {
      "name": "claimAndPass",
      "docs": [
        "Pays part of a slot's share to the recipient and funds a child gift with the rest."
      ],
      "discriminator": [
        13,
        151,
        176,
        133,
        54,
        228,
        158,
        112
      ],
      "accounts": [
        {
          "name": "payer",
          "docs": [
            "Pays network fees and the new accounts."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "recipient",
          "signer": true
        },
        {
          "name": "approver",
          "signer": true,
          "relations": [
            "parent"
          ]
        },
        {
          "name": "mint",
          "relations": [
            "parent"
          ]
        },
        {
          "name": "parent",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  114,
                  111,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "parent.drop_id",
                "account": "memeDrop"
              }
            ]
          }
        },
        {
          "name": "parentVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "parent"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "recipientToken",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "recipient"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "child",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  114,
                  111,
                  112
                ]
              },
              {
                "kind": "arg",
                "path": "args.child_drop_id"
              }
            ]
          }
        },
        {
          "name": "childVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "child"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "claimAndPassArgs"
            }
          }
        }
      ]
    },
    {
      "name": "createDrop",
      "docs": [
        "Creates a gift and deposits `share_units * slot_count` into its vault."
      ],
      "discriminator": [
        157,
        142,
        145,
        247,
        92,
        73,
        59,
        48
      ],
      "accounts": [
        {
          "name": "funder",
          "docs": [
            "Pays for the accounts, deposits the tokens and is where a refund goes."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "approver"
        },
        {
          "name": "mint"
        },
        {
          "name": "funderToken",
          "writable": true
        },
        {
          "name": "drop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  114,
                  111,
                  112
                ]
              },
              {
                "kind": "arg",
                "path": "args.drop_id"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "drop"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "createDropArgs"
            }
          }
        }
      ]
    },
    {
      "name": "refundExpired",
      "docs": [
        "Returns the unclaimed remainder to the funder at or after the deadline."
      ],
      "discriminator": [
        118,
        153,
        164,
        244,
        40,
        128,
        242,
        250
      ],
      "accounts": [
        {
          "name": "caller",
          "docs": [
            "Pays network fees and the funder's token account if it was closed in the meantime."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "mint",
          "relations": [
            "drop"
          ]
        },
        {
          "name": "drop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  114,
                  111,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "drop.drop_id",
                "account": "memeDrop"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "drop"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "funder",
          "relations": [
            "drop"
          ]
        },
        {
          "name": "funderToken",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "funder"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    }
  ],
  "accounts": [
    {
      "name": "memeDrop",
      "discriminator": [
        2,
        11,
        52,
        131,
        78,
        19,
        43,
        188
      ]
    }
  ],
  "events": [
    {
      "name": "dropCreated",
      "discriminator": [
        179,
        166,
        43,
        166,
        63,
        69,
        138,
        46
      ]
    },
    {
      "name": "dropRefunded",
      "discriminator": [
        191,
        181,
        79,
        55,
        32,
        239,
        186,
        66
      ]
    },
    {
      "name": "slotClaimed",
      "discriminator": [
        100,
        230,
        68,
        178,
        203,
        212,
        207,
        30
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "zeroShare",
      "msg": "A share must be greater than zero"
    },
    {
      "code": 6001,
      "name": "invalidSlotCount",
      "msg": "A gift needs between 1 and 100 slots"
    },
    {
      "code": 6002,
      "name": "amountOverflow",
      "msg": "The total amount is too large"
    },
    {
      "code": 6003,
      "name": "invalidExpiry",
      "msg": "The expiry must be between one minute and 30 days from now"
    },
    {
      "code": 6004,
      "name": "slotOutOfRange",
      "msg": "This gift has no such slot"
    },
    {
      "code": 6005,
      "name": "slotAlreadyClaimed",
      "msg": "This slot has already been claimed"
    },
    {
      "code": 6006,
      "name": "dropExpired",
      "msg": "This gift has expired and can only be refunded"
    },
    {
      "code": 6007,
      "name": "dropNotExpired",
      "msg": "This gift has not expired yet"
    },
    {
      "code": 6008,
      "name": "alreadyRefunded",
      "msg": "What was left of this gift has already been refunded"
    },
    {
      "code": 6009,
      "name": "nothingToRefund",
      "msg": "Every share of this gift was claimed, so nothing is left to refund"
    },
    {
      "code": 6010,
      "name": "wrongApprover",
      "msg": "This gift's approver did not approve the claim"
    },
    {
      "code": 6011,
      "name": "invalidSplit",
      "msg": "Passing a gift on must leave at least one unit for the next person"
    },
    {
      "code": 6012,
      "name": "maxDepthReached",
      "msg": "This gift has been passed along as many times as allowed and can only be claimed in full"
    },
    {
      "code": 6013,
      "name": "wrongMint",
      "msg": "This is not the token the gift holds"
    },
    {
      "code": 6014,
      "name": "wrongRefundWallet",
      "msg": "A refund goes only to the wallet that funded the gift"
    }
  ],
  "types": [
    {
      "name": "claimAndPassArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "slot",
            "type": "u8"
          },
          {
            "name": "keepUnits",
            "docs": [
              "Units the recipient keeps. The rest of the share funds the child gift. Zero passes it all on."
            ],
            "type": "u64"
          },
          {
            "name": "childDropId",
            "docs": [
              "Random ID for the child gift."
            ],
            "type": {
              "array": [
                "u8",
                16
              ]
            }
          },
          {
            "name": "childExpiresAt",
            "docs": [
              "The child's own deadline. It does not inherit the parent's."
            ],
            "type": "i64"
          },
          {
            "name": "childRosterCommitment",
            "docs": [
              "Commits to who the child gift is for."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "createDropArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "dropId",
            "docs": [
              "Random ID for the new gift. Its account address is derived from it."
            ],
            "type": {
              "array": [
                "u8",
                16
              ]
            }
          },
          {
            "name": "shareUnits",
            "docs": [
              "Units each slot pays. The funder deposits exactly `share_units * slot_count`."
            ],
            "type": "u64"
          },
          {
            "name": "slotCount",
            "type": "u8"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "rosterCommitment",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "dropCreated",
      "docs": [
        "A gift was funded. Emitted for roots and for children made by passing a share on."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "drop",
            "type": "pubkey"
          },
          {
            "name": "dropId",
            "type": {
              "array": [
                "u8",
                16
              ]
            }
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "funder",
            "type": "pubkey"
          },
          {
            "name": "approver",
            "type": "pubkey"
          },
          {
            "name": "parent",
            "docs": [
              "The default key for a root."
            ],
            "type": "pubkey"
          },
          {
            "name": "depth",
            "type": "u8"
          },
          {
            "name": "shareUnits",
            "type": "u64"
          },
          {
            "name": "slotCount",
            "type": "u8"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "dropRefunded",
      "docs": [
        "What nobody claimed went back to the funder."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "drop",
            "type": "pubkey"
          },
          {
            "name": "funder",
            "type": "pubkey"
          },
          {
            "name": "units",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "memeDrop",
      "docs": [
        "One funded gift. Its tokens sit in a vault only this account can sign for, split into equal",
        "shares called slots. Each slot pays out once, to whoever the approver confirms it is for.",
        "",
        "A gift is either a root, funded from someone's wallet, or a child, funded out of a parent's",
        "slot when its recipient kept part and passed the rest on."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "dropId",
            "docs": [
              "Random ID chosen by the creator. Part of this account's address."
            ],
            "type": {
              "array": [
                "u8",
                16
              ]
            }
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "mint",
            "docs": [
              "The only token this gift holds."
            ],
            "type": "pubkey"
          },
          {
            "name": "funder",
            "docs": [
              "Who funded the gift. What is left at expiry goes back to this wallet and nowhere else."
            ],
            "type": "pubkey"
          },
          {
            "name": "approver",
            "docs": [
              "The identity service key. Every claim needs its signature, given only after it has",
              "verified who the slot is for and which wallet they chose."
            ],
            "type": "pubkey"
          },
          {
            "name": "parent",
            "docs": [
              "The gift this one was passed on from, or the default key for a root."
            ],
            "type": "pubkey"
          },
          {
            "name": "depth",
            "docs": [
              "How many times the tokens were passed on before reaching this gift. A root is 0."
            ],
            "type": "u8"
          },
          {
            "name": "shareUnits",
            "docs": [
              "Units each slot pays."
            ],
            "type": "u64"
          },
          {
            "name": "slotCount",
            "type": "u8"
          },
          {
            "name": "claimedCount",
            "type": "u8"
          },
          {
            "name": "claimedBitmap",
            "docs": [
              "Bit `i` is set once slot `i` has paid out."
            ],
            "type": "u128"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "expiresAt",
            "docs": [
              "Claims are allowed strictly before this time, refunds at or after it."
            ],
            "type": "i64"
          },
          {
            "name": "rosterCommitment",
            "docs": [
              "Hash committing to who each slot is for. The mapping itself stays off chain."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "refunded",
            "docs": [
              "True once the unclaimed remainder has gone back to the funder."
            ],
            "type": "bool"
          },
          {
            "name": "keptUnits",
            "docs": [
              "Units paid straight to recipients."
            ],
            "type": "u64"
          },
          {
            "name": "passedUnits",
            "docs": [
              "Units moved into child gifts."
            ],
            "type": "u64"
          },
          {
            "name": "refundedUnits",
            "docs": [
              "Units returned to the funder."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "slotClaimed",
      "docs": [
        "A slot paid out. `kept_units + passed_units` is always the slot's whole share."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "drop",
            "type": "pubkey"
          },
          {
            "name": "slot",
            "type": "u8"
          },
          {
            "name": "recipient",
            "type": "pubkey"
          },
          {
            "name": "keptUnits",
            "docs": [
              "Units sent to the recipient's own wallet."
            ],
            "type": "u64"
          },
          {
            "name": "child",
            "docs": [
              "The child gift the rest went into, or the default key when the recipient kept everything."
            ],
            "type": "pubkey"
          },
          {
            "name": "passedUnits",
            "type": "u64"
          }
        ]
      }
    }
  ],
  "constants": [
    {
      "name": "maxDepth",
      "docs": [
        "Most times a gift can be passed along. A gift at this depth can still be claimed in full."
      ],
      "type": "u8",
      "value": "5"
    },
    {
      "name": "maxExpirySeconds",
      "docs": [
        "Longest time a gift stays claimable before its funder can take back what is left."
      ],
      "type": "i64",
      "value": "2592000"
    },
    {
      "name": "maxSlots",
      "docs": [
        "Most people one gift can be split between. Slots are tracked in a 128-bit map."
      ],
      "type": "u8",
      "value": "100"
    },
    {
      "name": "minExpirySeconds",
      "docs": [
        "Shortest time a gift stays claimable. One minute, so a test gift can be shown expiring."
      ],
      "type": "i64",
      "value": "60"
    }
  ]
};
