# pi-links

Liste filtrable des liens et fichiers cités dans les 10 dernières réponses de Pi,
pour les ouvrir au bon endroit (agents#168, epic agents#167).

## Utilisation

- `Hyper+b` (Ctrl+Option+Shift+Command+B) ou `/links`
- taper pour filtrer (recherche floue), `↑` `↓` pour choisir
- `⏎` ouvre avec l'outil par défaut :

  | Cible | Outil |
  |---|---|
  | `.md` | Plannotator (`sf-plannotator`) |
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

## Limites

- lecture seule : l'extension ne modifie ni la session ni les messages
- sessions distantes non gérées
- Plannotator est seulement lancé ; le retour des annotations dans Pi est l'objet
  de agents#169

## Fichiers

- `links.ts` : logique pure (extraction, résolution, titre → ligne, outils)
- `index.ts` : raccourci, commande, liste et lancement
- `links.test.ts` : `node --test links.test.ts`
