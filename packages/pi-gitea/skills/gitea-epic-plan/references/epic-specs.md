# Descriptions propres à chaque epic

Le helper Factory accepte un fichier **optionnel** `epic-specs.json` à côté des quatre sources historiques. Le but est de conserver un objectif commun sans recopier sa description dans toutes les epics locales ou modifier celles qui ne sont pas concernées.

```json
{
  "version": 1,
  "epics": [
    {
      "key": "EPIC-LOCAL",
      "content": "# Objectif local\n\n## Objectif\nDécrire le chantier de ce dépôt.\n\n## Critères globaux\nLes tâches locales sont acceptées.\n"
    }
  ]
}
```

- `key` désigne une clé epic déjà déclarée dans `lot-issues.md` ; clé inconnue, tâche ou doublon = refus.
- `content` est le Markdown inline complet de la description. Aucun chemin de fichier externe, template exécutable ou code n'est chargé.
- Une entrée remplace seulement le contenu provenant de `spec.md`. Titre Gitea, parent, cadre géré, backlinks et références secondaires restent générés par les règles existantes.
- Une epic sans entrée utilise `spec.md`, sans changement du comportement historique. Les tâches restent rendues depuis `tasks-plan.md`.
- Chaque description comporte titre, Objectif/Objectifs et Critères globaux/d'acceptation. Les markers réservés et déclarations de parent actives sont refusés ; la hiérarchie appartient à la table.
- Le fichier est un objet versionné contenant uniquement version/epics ; chaque entrée contient uniquement key/content. Pas de format alternatif implicite.

## Intégrité et relecture

Fichier régulier local uniquement, jamais symlink/répertoire, borne de 512000 octets comme les autres sources. Seul ENOENT signifie absence optionnelle ; erreur d'accès/lecture refuse. Le JSON brut est inclus dans les empreintes source et intention et dans le plan/journal du batch. Ajouter, enlever ou modifier le fichier invalide les approbations précédentes, y compris après une première écriture.

Plan, batch, opération une clé et vérifications de writeback utilisent le même lecteur et renderer. Le writeback reste limité aux seuls issue_id/url/state : ni description, ni fichier optionnel n'est réécrit par le helper. Aucune publication/reload ou écriture Gitea au chargement.

## Préserver une epic historique

Copier dans son entrée la **description approuvée provenant des sources Factory**, pas un body distant entier avec markers/parents/backlinks. Comparer le dry-run aux faits frais : l'epic doit être strictement inchangée si elle n'a aucun nouveau lien retour. Pour une epic ayant de nouveaux enfants, seuls les backlinks attendus doivent varier.

Ne pas copier/adopter silencieusement un scope distant divergent pour faire passer le garde. Une divergence impose revue et décision, comme auparavant.

Cette option n'assouplit pas la qualification : une epic ready reste limitée aux backlinks. Une modification de sa description demeure refusée, même via une entrée propre. Issues assignées/actives/fermées, pins, CAS, consentement, profils de références et anti-rejeu conservent leurs gardes.

## Validation

Les tests `tests/epic-specs.test.mjs` couvrent fallback legacy exact, descriptions distinctes, parent/backlinks, keys/schema réservés, lecture bornée, ajout/retrait/édition post-approbation, secret interdit, pins et conservation byte-for-byte d'une epic ready lors d'une modification du scope commun. L'application réelle d'un lot distant reste séparément autorisée.
