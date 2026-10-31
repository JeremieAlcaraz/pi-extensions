# Templates ciblés, jamais écrasés

Après choix du dépôt porteur et accord de scaffold, créer seulement les fichiers absents :

- [spec](../assets/spec.md)
- [tasks-plan](../assets/tasks-plan.md)
- [lot-issues](../assets/lot-issues.md)
- [ai-resume](../assets/ai-resume.txt)

Exemple mono-repo synthétique owner/example, clés EPIC-EXAMPLE et TASK-EXAMPLE, slug epic-example : remplacer explicitement les exemples et remplir le contenu avant acceptation. Vérifier les permissions de lecture de tous les dépôts ; aucune forge réelle n’est présumée.

Créer index/_archive seulement si absents et si scaffold approuvé ; ne pas modifier les autres epics. L’index garde slug/titre/status/owner/liens/dossier selon le contrat local ; ajouter une entrée précisément relue, sans réécrire sa table. À l’archive autorisée, conserver l’entrée historique et les anciennes références.

Pour multi-repos, ajouter les colonnes repo/related_umbrellas, placer role:umbrella sur le root porteur, ajouter les epics locales parentes des tâches ; lire [umbrella.md](umbrella.md). Le template n’invente pas une session Pi ni des métriques. Aucun script d’initialisation automatique qui écrase un existant.
