# Pistes de scan — jamais des verdicts

Limiter au périmètre autorisé. Commencer par l’arborescence, les points d’entrée, les tests et docs/ADR. Lire les fichiers avec les outils locaux ; utiliser `rg --files` avec exclusions `.git`, dépendances, builds, générés et secrets. Ne pas scanner `.env`, clés privées ou dumps personnels pour ensuite les afficher.

| Famille | Signal à explorer | Vérification requise / faux positif fréquent |
|---|---|---|
| Dette | TODO/FIXME, code dupliqué, taille/complexité | Usage actuel et coût concret ; TODO documenté sans défaut n’est pas une issue validée |
| Architecture | Imports transverses, responsabilités mêlées | Convention/ADR et chemin appelé ; barrel ou dépendance déclarée ne prouve pas un cycle |
| Performance | Query dans boucle, synchronisme, pagination | Volume, chemin et reproduction ; petite collection/cache peut rendre le signal non pertinent |
| Sécurité | Auth, validation, SQL dynamique, exposition de secrets | Contrôle amont et atteignabilité ; fixture synthétique/test-only n’est pas un secret de production |
| Produit | Parcours utilisateur absent/incomplet | Besoin confirmé et coût utilisateur ; absence de facturation n’est pas un défaut pour un produit gratuit |

Exemples locaux non destructifs, uniquement sur les dossiers sources retenus :

```sh
rg -n 'TODO|FIXME|HACK' src
rg -n 'findAll|SELECT \*|readFileSync' src
rg -l 'password|api_key|private_key' src
```

La dernière commande retourne seulement des noms de fichiers : ne pas copier les lignes sensibles dans le rapport. Ces commandes peuvent manquer des défauts et produire des faux positifs. Lire le contexte avant scoring. Ne pas faire `npx` avec installation implicite pour obtenir madge/autres outils ; proposer l’installation séparément si indispensable. Un `npm audit` sollicite un service externe avec des métadonnées de dépendances : vérifier consentement/politique réseau et outil disponible ; une erreur ou un résultat absent ne vaut pas « zéro vulnérabilité ».

Conserver les preuves sous forme de chemin/ligne, scénario et constat redigé sans secret. Pour un test temporaire, rester isolé hors code courant et déclarer précisément ce qui est prouvé. Ne pas « réparer pour vérifier » le repo audité sans autorisation distincte.
