# pi-extensions-manager

Gestionnaire d’extensions intégré à la TUI de Pi 1.0.0, accessible sans quitter
la session ni lancer `pi config` dans un autre processus.

## Utilisation

Le harness découvre déjà `~/code/agents/harness/pi/extensions`. Effectuer un premier `/reload`
dans Pi pour charger cette nouvelle commande, puis ouvrir :

```text
/extensions
/extensions subagent
```

- Taper pour rechercher par nom ou chemin, avec recherche fuzzy (`psa` trouve
  `pi-subagent`).
- `↑` / `↓`, `PageUp` / `PageDown` : naviguer.
- `Espace` : préparer une activation/désactivation ; `*` signale une bascule
  en attente.
- `Tab` : filtrer toutes les extensions, les activées, puis les désactivées.
- `Entrée` : enregistrer les bascules et recharger dans la même session.
- `R` majuscule (`Maj+r`) : fermer le panneau, enregistrer les bascules éventuelles
  et recharger Pi, même sans changement. Le `r` minuscule reste utilisable dans la
  recherche. Le panneau se ferme avant le rechargement.
- `Échap` / `Ctrl+C` : fermer en annulant les bascules préparées.

La liste affiche des noms courts (`pi-memory`, `pi-references`…) en conservant le
préfixe `builtin:` pour les extensions intégrées. Le chemin complet de l’extension
sélectionnée reste visible en dessous de la liste.

Les lignes indiquent leur portée globale ou projet. Les bascules modifient la
portée qui déclare la ressource, comme les réglages natifs, et restent enregistrées
aux prochains démarrages. Aucun paquet n’est installé, mis à jour ou supprimé.
Les ressources de paquets absents sont ignorées.

Le panneau affiche **l’activation configurée**, comme `pi config`. Ce statut
ne prouve pas qu’une extension a réussi son chargement : les erreurs de chargement
restent signalées par Pi. Les extensions temporaires imposées par `-e`, les
restrictions `--no-extensions` et les factories injectées par un SDK ne sont pas
pilotées par ce panneau. Une extension sans réglage déclaré n’y apparaît pas.

L’application attend que Pi soit au repos et sans messages en attente ; sinon
aucun changement n’est enregistré et un message demande de réessayer au repos.
Le rechargement suit le cycle natif de Pi (y compris le nettoyage des autres
extensions). Les dépendances ESM déjà mises en cache peuvent toujours nécessiter
un redémarrage. Désactiver le gestionnaire lui-même retire `/extensions` après
rechargement ; `pi config` permet de le réactiver.

L’extension utilise les API publiques de résolution, de réglages, de panneau et
de rechargement de Pi. Elle ajoute une seule commande, aucun outil ni skill pour
le modèle, et ne déclenche aucun appel au modèle.

## Vérification

```sh
node --test extensions/pi-extensions-manager/tests/*.test.mjs
```

Dix tests vérifient les noms courts, la recherche, la touche R, l’annulation, l’application au repos, les
filtres de paquets, les réglages de projet et la préservation des autres champs.
Le test de cycle de vie ouvre une vraie TUI Pi **isolée et hors ligne**, active
puis désactive une extension fictive depuis le panneau, teste R sans aucune bascule et vérifie le même PID,
la même session et la conservation d’un marqueur d’historique. Il n’appelle aucun
modèle et ne modifie pas la configuration personnelle.
