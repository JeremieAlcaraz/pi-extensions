# Reprise Pi honnête

Epic, Current status, Last sync, Token usage, Resume command, Resume id stable for epic, Previous resume ids, What changed, Blockers, Next 3 actions sont requis. Exactement trois actions proposées ; elles ne sont pas des autorisations de les exécuter.

Statuts locaux : draft, ready, in_progress, done, archived. draft = proposition ; validation/dry-run possibles, apply interdit. Marquer ready/in_progress seulement après acceptation du plan. done n’autorise plus création/modification distante, seulement réconciliation sans écriture et garde d’archive. Aucun contrôle structurel ne prouve une acceptation humaine ou un commit Git accepté.

Last sync : date ISO réelle du dernier fait vérifié, ou unavailable avant premier sync. Token usage : unavailable, éventuellement précision entre parenthèses ; ne pas fabriquer total/input/output. Les métriques vérifiées peuvent être conservées dans une preuve distincte, pas supposées requises pour synchroniser.

Resume command : commande Pi réellement connue `pi --resume`, `pi --resume <session.jsonl>` (chemin avec espaces entre guillemets) ou unavailable si aucune commande déterminée. Ne pas exécuter la ligne depuis le helper, passer en shell ou inventer une commande Codex. Conserver l’ID stable connu et les anciens IDs lors d’une bifurcation, unavailable quand inconnu ; relire la preuve de session avant d’affirmer qu’un chemin est exécutable.

Maintenir What changed / Blockers avec opérations confirmées, incertaines et les IDs/keys à réconcilier. Après unknown/partial, garder les sources et receipts : pas de nouveau POST/rollback. Un nouveau dry-run scoped peut trouver la clé créée ; divergence ou plusieurs propriétaires = arrêt et décision humaine. Synchroniser index/reprise après faits confirmés et accord, sans remplacer leur contexte historique.

Pour un [lot approuvé](batch.md), conserver le journal wx/0600 complet : header du plan, deltas de reçus fsync, bindings finaux ou erreur. `reconcile` lit sans écrire sur la forge ; `--resume-from` lie une nouvelle proposition au journal d'échec et à la même intention source. Montrer ce reste à faire et demander un nouvel accord avant une nouvelle tentative, jamais réutiliser l'ancien consentement ni changer de journal pour contourner l'arrêt. Si la fin du JSONL est tronquée, status-only et lectures indépendantes ; aucun fallback/replay d'un checkpoint ancien. Le helper met à jour la table uniquement si annoncé, pas ce fichier ni Git.
