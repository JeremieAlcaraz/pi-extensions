# Arrêt et réconciliation

Les erreurs affichent uniquement code/outcome/status, jamais exception brute/token. Une écriture suivie d’une divergence vérifiée retourne `partial` ; timeout/408/5xx reste `unknown` même après d’autres étapes. Une première 4xx rejetée retourne `rejected`. Ne pas retenter automatiquement, rouvrir des sources ou supprimer les pages créées en guise de rollback.

## Reprise après wiki partiel

1. Arrêter au premier échec, conserver le plan et l’outcome. Lire les vrais faits : catalogue/détails/commits wiki, source complète, commentaires/timeline/labels.
2. Si les pages créées contiennent exactement les snapshots et le contenu calculé depuis les sources inchangées : un **nouveau dry-run** reconnaît/revalide ces pages, propose les pages/index manquants sans duplication.
3. Si un commentaire a été accepté : retrouver exactement un marqueur scoped/corps attendu, vérifier la source et les seuls effets autorisés (compteur/date/version, labels de statut retirés, fermeture éventuelle). Ne pas refaire un POST.
4. Si l’archive est déjà complète : plan/noop vérifié sans nouvelle écriture ; si la source a une discussion/champ métier modifié ou un événement reopen ultérieur, refuser plutôt que consommer l’ancien marqueur pour un nouveau cycle.
5. Présenter le nouveau plan et sa nouvelle fingerprint et demander un accord frais avant toute continuation. La stabilité d’une fingerprint ne prouve pas un consentement neuf ni l’absence d’effet d’un ancien timeout.

Le helper ne stocke pas un journal distribué et n’autorise pas de replay en background. En cas de snapshot/page/manque/éligibilité inexpliqué : revue humaine, pas réconciliation calculée en remplacement de l’accord. Une course après dernier GET reste possible sans CAS serveur ; ce qui est effectivement observé doit être bloqué, pas ignoré.

## Pages legacy et import manuel

Le format incubateur n’embarque pas de snapshot vérifiable et peut réutiliser une page contenant une discussion ancienne. Sa seule présence n’autorise donc **ni overwrite ni fermeture** dans Archive. Conserver cette page, comparer les corps/commentaires/metadata/liens, choisir un import documentaire distinct soumis à revue. Aucun chemin automatique d’adoption du frame/snapshot ni modification des anciens scripts dans T07. Une page enrichie/promue après l’archive est également protégée du replay d’archive.
