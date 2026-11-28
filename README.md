# Overmind for Bitburner

Overmind plays [Bitburner](https://github.com/bitburner-official/bitburner-src) v3.0.1 by itself: it hacks, trades,
joins factions, buys and installs augmentations, runs the corporation, gang, sleeves, Bladeburner, IPvGO and the dark
net, and breaches each BitNode on its own. A panel in the game (the Eye) shows what it is doing.

## Start on a new save

1. Click **Exit Tutorial** in the game.
2. In the terminal, on `home`:

   ```
   wget https://raw.githubusercontent.com/kedearian/Overmind-Bitburner-Public/main/scripts/pull.js pull.js
   run pull.js
   ```

   `pull.js` copies every script from this repo onto `home`.
3. Run the brain, with nothing else running on `home`:

   ```
   run os-brain.js --full-auto
   ```

That is all. The brain picks its own steps, installs, and next BitNode.

## Notes

- Version 1.0.0, made for Bitburner v3.0.1. Other game versions may not work.

## License

MIT, see [LICENSE](LICENSE).
