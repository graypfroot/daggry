<img src="build/icon.svg" width="96" alt="">

# daggry

yet another minecraft launcher. the others work fine, i just got sick of looking at them. (norwegian for daybreak, since every other sunrise name was taken)

not usable yet. the ui is mostly there, modrinth search works, importing modpacks and modlists works. login is written but minecraft has to approve the app before it'll let anyone in. launching is written too but nobody's played on it yet, because of the login thing. vanilla, fabric, quilt, forge and neoforge.

login is microsoft only, and the account has to own java edition or it won't download the game. no cracked accounts, no offline accounts, don't open an issue about it.

it can copy your instances over from the minecraft launcher, prism, curseforge and the modrinth app. it only reads the old ones, so if this breaks you still have them. game files you already have get reused, only the missing ones get downloaded.

no ads ever. no one will be talking to you about toothpaste while you try to play minecraft, like a certain company that has forge in its name. (not forge or neoforge, they're fine.)

## dev

```
npm install
npm run dev
```

that's just the ui in a browser with a fake login. `npm run app` is the actual app, `npm test` runs the tests.

mods and packs come from [modrinth](https://modrinth.com). curseforge wants an api key, so that's a later problem.

daggry@hourofjoy.wiki if something's on fire.

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
