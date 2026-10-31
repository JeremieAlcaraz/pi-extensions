# Frontière GitHub — standards préservés, pas un adaptateur prétendu livré

La fusion des sources write-issue/triage ne supprime pas le besoin GitHub. Cette référence conserve les règles pertinentes de rédaction ; le helper Author est **Gitea uniquement**. Les anciens fichiers ne sont pas supprimés dans T04 et la migration de découverte devra préserver cette référence.

## Routage explicite

Pour une cible github.com : annoncer GitHub, résoudre owner/repo, ne pas utiliser la CLI Gitea, une auth Tea, la forge par défaut ou une URL Gitea « équivalente ». Un commentaire d’intention sur Audit/Gitea n’autorise pas une écriture GitHub. Choisir le workflow GitHub existant et approuvé ; s’il manque, livrer le draft et demander l’adaptateur, pas improviser une mutation.

Avant toute API/CLI GitHub réelle, consulter [REST issues officiel](https://docs.github.com/en/rest/issues/issues) et la documentation de l’outil installé pour sa version, ses droits et les fonctionnalités effectivement disponibles. Aucun appel GitHub, install/auth nouvelle ni adaptateur exécuté dans T04.

## Standards conservés

- Titre anglais, sentence case, symptôme concret pour bug ; impératif pour évolution. Éviter is not working, broken, Add new feature et capitalisation de chaque mot.
- GitHub : conserver la convention du repository sur les préfixes ; la règle ancienne sans préfixe ne s’applique **pas** aux titres Gitea `[BUG]/[TASK]/[STORY]/[EPIC]`.
- Bug : description, reproduction, attendu/observé, environnement pertinent et captures redigées si autorisées.
- Évolution : problème, utilisateurs/use cases, solution et alternatives ; scope/non-goals et critères exploitables.
- Issue vague : demander les éléments manquants, ne pas inventer reproduction ou faire passer ready arbitrairement.
- Type GitHub natif : vérifier disponibilité/permissions/contrat courant, ne pas supposer un flag --type ni traduire le champ vers Gitea. Labels existants, priorité et complexité justifiées ; pas de déclencheur deploy/release appliqué par nettoyage.
- Chercher doublons ouverts/closes, comparer avant/après, obtenir accord sur le contenu et les mutations exactes, puis vérifier indépendamment ; pas de close/stale/keep autonome ni Generated with Claude Code non pertinent.

Cette préservation documentaire n’est pas une certification de routing ou d’exécution GitHub. Aucun type GitHub supposé natif sur Gitea, aucun nouveau skill global GitHub exposé par ce package.
