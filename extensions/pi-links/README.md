# pi-links

Liste filtrable des liens et fichiers cités dans les 10 dernières réponses de Pi,
pour les ouvrir au bon endroit (agents#168, epic agents#167).

## Utilisation

- `Hyper+b` (Ctrl+Option+Shift+Command+B) ou `/links`
- taper pour filtrer (recherche floue), `↑` `↓` pour choisir
- `⏎` ouvre avec l'outil par défaut :

  | Cible | Outil |
  |---|---|
  | `.md` | Plannotator (`plannotator annotate`) |
  | code / texte | nvim à la ligne, dans un nouveau panneau TUIOS |
  | URL | navigateur |
  | dossier | superfile dans un nouveau panneau TUIOS (Finder hors TUIOS) |
  | PDF, images… | app par défaut de macOS |

- `→` (ou `tab`) : « Ouvrir avec… » (nvim, Typora, Finder, app par défaut, copier…)
- `y` (filtre vide) ou `ctrl+y` : copie le lien (`file://…#L42` pour un fichier)
- `esc` : fermer

Hors TUIOS, nvim et superfile s'ouvrent dans kitty.

## Ce qui est reconnu

- URLs `http(s)://` et `file://`
- chemins absolus, `~/…`, relatifs (résolus contre le dossier de la session,
  puis la racine Git)
- liens Markdown `[texte](chemin)` et `[texte](<chemin avec espaces>)`
- suffixes `:42`, `:42:7`, `#L87`, `#L87C3`
- ancres `#titre` (accents et `%` acceptés) : converties en numéro de ligne en
  cherchant le titre Markdown (slug façon GitHub, doublons `-1`, `-2`)

Les chemins qui n'existent pas sont ignorés, les doublons fusionnés.
La réponse la plus récente vient en premier.

## Revues Plannotator

Choisis un Markdown dans `/links`. Plannotator s’ouvre sans bloquer Pi, qui peut
suivre plusieurs revues en parallèle. Le pied de page indique leur nombre.
Au moment de l’envoi, les annotations apparaissent sous « Annotations sur … »
dans la conversation Pi d’origine. Si Pi travaille encore, elles attendent.
Pi reçoit la consigne de répondre sans modifier le fichier. Quitter une revue
sans envoyer d’annotations ne publie rien.

Sur macOS, si le client TUIOS attaché tourne dans Kitty ou Ghostty, un envoi
d’annotations resélectionne le panneau Pi d’origine et remet le terminal au
premier plan, même si Pi travaille encore. Le navigateur n’est pas fermé.

Il faut un CLI `plannotator` avec `annotate --gate --json --result-file`.
Chaque résultat est écrit dans un dossier privé sous
`~/.plannotator/feedback/pi-links/`. Si Pi est quitté, rechargé ou change de
session avant la livraison, le résultat reste récupérable à cet emplacement.
Pi signale au démarrage les retours déjà présents, sans les réinjecter :
`source.json` identifie le document et `result.json` contient le retour.

## Limites

- sessions distantes non gérées
- aucune réécriture des réponses ni interception des clics Markdown

## Fichiers

- `links.ts` : logique pure (extraction, résolution, titre → ligne, outils)
- `index.ts` : raccourci, commande, liste et lancement
- `feedback.ts` : suivi des revues et conservation des résultats
- Tests : `node --test *.test.ts`
