# Sélection et contexte — lectures seulement

Le [helper Execute](../../../scripts/issue-execute.mjs) lit le backlog paginé jusqu’à une page vide (200 entrées maximum), puis relit chaque issue. Une lecture échouée/incomplète n’autorise jamais une sélection positive. Aucun label n’est créé ou réécrit par pick/context.

Disponibilité : une seule qualification type task/story/bug/feature/refactor, ouverte, non verrouillée, un seul ready canonique ou legacy/casse, non assignée. Priorité p0..p3 et complexité c1..c3 doivent être uniques et comprises. Ne pas convertir high/medium/low silencieusement : fournir un mapping expressément décidé via `--legacy-priority-map '{"high":"p1","medium":"p2","low":"p3"}'` si c’est la convention réellement approuvée du repo.

Lire les `/dependencies` natifs paginés de chaque record de manière transitive. Chaque prérequis doit être closed et avec un seul done (pas cancelled, ni done/open), y compris ses ancêtres. Maximum 200 nœuds ; doublons/cycles/bornes/pagination stagnante ou scope indéterminé arrêtent le claim. Identité issue = origine + dépôt + numéro ; URL web exacte sans userinfo/query/fragment ou repository.full_name concordant. Aucun endpoint n’est suivi depuis une URL de reçu.

Une dépendance cross-repo exige `--allowed-repos owner/authority,owner/secondary` explicitement autorisé (maximum 16, incluant le dépôt courant). Pas de recherche globale dans la forge. Le snapshot et le scope sont liés à l’empreinte du claim. Une fois les gardes satisfaites, trier priorité croissante, complexité croissante, date de création croissante et numéro pour les ex æquo. Les prérequis fermés ne sont pas « pickés » ; les prérequis ouverts sont traités comme des tâches séparées après décision humaine, jamais pris en cascade.

`context --issue N` suit seulement les lignes exactes Parent epic/umbrella hors fences, en respectant type et rôle, jusqu’à 16 niveaux. Une tâche a une epic, une epic locale un umbrella ; root/related umbrellas ne créent pas un second parent. Les liens retour et enfants ne sont pas exécutés. Parent ≠ dependency : la navigation ne crée ni edge, ni claim, ni clôture.

Les résultats `eligible`/`unavailable` sont une photographie, pas une réservation, ni une certification de toute la forge. Le helper ne peut vérifier la qualité métier de critères de ready à lui seul ; le skill lit l’issue et le code avant accord/claim. Snapshot/rereads ne donnent aucune transaction distribuée.
