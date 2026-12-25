# REPRISE — Sharing Cards (ex « Table des Doubles »)

À coller en début de nouvelle session : « Lis table-des-doubles/REPRISE.md et continue. »

## Adresses
- Site : https://table-des-doubles.vercel.app (URL inchangée malgré le nouveau nom)
- Code : GitHub `woirinalex178-cloud/avatar-prof`, branche `claude/relaxed-galileo-u5yzct`, dossier `table-des-doubles/`
- Tâches utilisateur : `A-FAIRE.md` · Concurrence : `CONCURRENCE.md`

## Infra
- **Supabase** `zfnjljfmhlnctlidtvqm` (eu-west-3). Clé publique dans `config.js`.
  - Tables : settings, profiles (18+ via `check_age`), sets, cards (~116k, 7 langues), collection, listings, offers, messages, posts, reports, reviews, auth_checks, pokemon_names, sync_queue, `private.app_secrets`.
  - RPC : offer_action, finalize_offer, auto_release, attach_auth, my_progress, coll_info, scan_match, jp_to_fr, delete_my_account, check_cron_token, copy_en_set, copy_intl.
  - Déclencheurs : `offers_before_insert` (frais, plafond 100 € nouveaux comptes), `listings_before_insert` (**doubles uniquement ×2, 3 annonces/carte, 30 actives**, photo ≥ 50 €, code de vérif), filtre coordonnées `guard_text`.
  - Vue `public_profiles` : rating, reviews_count, verified, **passionne** (≥100 cartes ou 1 extension à 50 %), **filleuls** (actifs).
  - **Parrainage** : `profiles.ref_code` / `referred_by` / `free_trades` (3 par défaut). RPC `apply_referral(code)` (+1 filleul, ≤7 j après inscription). Trigger `profiles_ref` : +1 parrain à la 1re transaction du filleul. `offers_before_insert` consomme un `free_trades` si `trade_fee` > 0. Lien : `/?ref=CODE` (capturé dans localStorage `sc_ref`).
  - Droits : `authenticated` ne peut écrire que pseudo, region, accepted_rules_at (+ id, birthdate à l'insertion).
  - Cron : sync-cards (1 min), refresh-prices (**chaque nuit** 3h17), purge-price-history (le 1er du mois), auto-release (h:07), release-payouts (15 min).
  - Edge functions : `sync-cards`, `payments` (checkout/connect/webhook/release, verify_jwt off), `img` (proxy tcgdex).
  - Secrets (dans Supabase uniquement, jamais dans le chat) : STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_WEBHOOK_SECRET_CONNECT, CRON_SECRET.
- **Stripe** Connect Express, séquestre (charges et transferts séparés), **mode test**, 2 webhooks.
- **Vercel** : équipe `team_rtfEEmT0BrvApJexTj1FsiDo`, projet `table-des-doubles` (`prj_KNpBSY9eunXrqV8ThzHV79GRFuB9`). Déployer via `create_deployment` gitSource (org woirinalex178-cloud, repo avatar-prof, ref = branche, sha) + `projectSettings.rootDirectory = "table-des-doubles"`.

## Adresses & profils (ajout 30/09)
- Table `addresses` (privée, RLS propriétaire). RPC `offer_address(offer)` : adresse du partenaire seulement si statut `paid`. Trigger `offers_ship_addr` : pas d'expédition sans adresse du destinataire.
- Offre payée → bouton « 📦 Préparer l'envoi » : adresse, lien Lettre suivie, étiquette imprimable (`printLabel`, A6).
- `profiles` : avatar (`k:h`, 8 créatures × 8 teintes via `critterSVG`), bio, fav, theme, show_collection, show_badges, badges (sync `rpc set_badges` dans `checkUnlock`). Filtre anti-coordonnées sur pseudo/bio/fav.
- Page publique `#/membre/<id>` (`public_collection` respecte show_collection). Guide `#/guide` (`guide.js`).

## Cotes (ajout 02/10)
- Table `price_history` (tcg_id, d, price) remplie par le trigger `cards_price_hist` (cartes EN ≥ 0,50 €, variation ≥ 2 %), qui renseigne aussi `cards.price_prev/price_prev_at` (recopiés par `copy_en_set`). Front : `trend(c)` (▲▼ %) et `sparks()` (courbe 1 an sur la fiche d'annonce).

## Bordereaux prépayés (ajout 01/10)
- `addresses.phone` (exigé par les transporteurs). Œil afficher/masquer sur tous les mots de passe (MutationObserver `eyes()`).
- `offers.ship_mode` (manual/relay/home) + `ship_price` (trigger `offers_ship_price`, tarifs `settings.ship_relay/ship_home`), ajouté au checkout Stripe.
- Table `shipments` (1 par envoi). Vente payée → colis vendeur créé payé (trigger `offers_paid_shipment`). Échange → `rpc order_label(offer, mode)` puis `payments/label` (Stripe) → webhook met `paid`.
- Edge `shipping` : `/relays?zip=`, `/create` (génère le PDF dans le bucket privé `labels`, renseigne le suivi dans l'offre), `/webhook` (à brancher). **Boxtal API v3 branché** (token `/iam/account-app/token`, points relais `/shipping/v3.2/parcel-point-by-shipping-offer`, commande `/shipping/v3.1/shipping-order`, documents, suivi, webhooks `TRACKING_CHANGED`/`DOCUMENT_CREATED` signés HMAC `x-bxt-signature`, secret = HMAC(BOXTAL_SECRET,'sharing-cards-webhook')). Codes d'offre dans `settings.boxtal_relay_offer` (MONR-CpourToi, vérifié) / `boxtal_home_offer` (POFR-ColissimoAccess, **à vérifier**). Étiquettes réelles seulement si secret `BOXTAL_LIVE=1`, sinon PDF d'essai. Diagnostic : `/shipping/status?zip=` (jeton cron). Au passage en réel : vider les `addresses.relay` dont l'id commence par `TEST-`.
- `addresses.relay` = point relais de réception choisi (Compte ou formulaire d'achat).
- Sources des fonctions : `supabase/functions/payments`, `supabase/functions/shipping`.

## Front (JS vanilla, sans build)
`index.html`, `style.css` (thème tapis vert/or), `app.js` (routeur, vues), `auth.js` (authenticité photo), `game.js` (51 badges dont 3 Ambassadeur, XP, défis), `legal.js` (7 textes légaux), `sw.js` (cache `tdd-v12`), `intro.js` (cinématique dragon original, 1re visite, `localStorage sc_intro`, lien « Revoir l'intro » `[data-intro]`), `critters.js` (8 créatures SVG originales, attraper = badge secret `x_catch`), `fx.js` (tilt 3D + holo sur `.tile`, apparitions `.rv`, braises canvas, compteurs), `affiche.html` + `img/qr-boutique.png`, `manifest.json`, `img/` (logo, bannière, icônes, og).

## Décisions prises
- **Aucun visuel Pokémon officiel en décoration** (risque Nintendo) : dragon et créatures sont des créations originales ; seules les images de cartes du catalogue sont utilisées.
- Frais façon Vinted : vendeur 0 %, acheteur 0,50 € + 3 %. Échanges gratuits (bêta).
- 18+, aucune coordonnée, tout passe par l'appli, séquestre, auto-libération 7 j.
- Positionnement : **réservé aux collectionneurs passionnés** (règles anti-revendeurs en base).

## Modération, RGPD, frais d'échange, souhaits, CSV, défi hebdo (ajout 21/10)
- **Admin** : `profiles.is_admin` (coché pour alex_et_celeste), `suspended_until` / `suspend_reason`, `last_seen` (RPC `touch_me()` à chaque session). Trigger `block_suspended` sur listings/offers/posts/messages/reviews.
- **Page `#/moderation`** (visible seulement si `is_admin`, lien dans Compte) : 3 onglets.
  - Signalements : `admin_reports(status)` + `admin_act(report, action, note, days)` — actions `remove` / `suspend` (7 j) / `ban` / `dismiss` / `unsuspend`. `reports` a maintenant `status`, `target_user` (rempli par le trigger `reports_before_insert`), `handled_by/at`, `note`. Signalement possible sur annonce, post, **message** et profil, avec motif (`reportModal`).
  - Litiges : `admin_disputes()` (messages, contrôles d'authenticité, suivis) + `admin_offer_resolve(offer, 'release'|'refund'|'reopen'|'note')`. Remboursement : `offers.refund_requested/refunded_at` → route `payments/refunds` (cron 15 min) qui appelle `stripe.refunds.create`.
  - RGPD : compteurs + bouton « Lancer la purge » (`admin_purge()` → `rgpd_purge()`), cron quotidien 4 h 23. Purge : messages/posts > 3 ans, contrôles > 2 ans, signalements traités > 1 an, comptes sans visite depuis 3 ans anonymisés (sauf transaction en cours), journal `rgpd_log`.
- **Frais d'échange payés** : `offers.trade_paid_buyer/seller` (+ `trade_session_*`). `offers_before_insert` ne met plus `trade_fee` à 0 quand un `free_trades` est consommé : il marque la part de l'acheteur comme payée. `offer_action('accept')` consomme un `free_trades` du vendeur sinon laisse l'offre en `accepted`, action `tradepay` (mode test) ou route `payments/trade` (Stripe) → webhook → `trade_fee_paid(offer, role)` → `paid` quand les deux ont payé.
- **Liste de souhaits** : table `wishlist` (RLS propriétaire), étoile ☆ sur les cartes (classeur, scan, annonce), page `#/souhaits` avec les annonces correspondantes, tri « ⭐ Ma liste » sur la table, `public_wishlist(user)` sur le profil public (respecte show_collection).
- **Import / export CSV** du classeur : bouton dans le classeur et dans Compte. Colonnes `extension;numero;nom;quantite;langue`, rapprochement en base par `csv_match(rows, lang)` (code d'extension, nom FR/EN, numéro sans zéros), aperçu avant import, export UTF-8 avec la cote.
- **Défi de la semaine** (`game.js`) : 5 défis en rotation (cartes ajoutées, scans, doubles posés, souhaits, contrôles), compteur local par semaine ISO, trophée `x_week` (3 semaines réussies). Affiché dans le classeur et les trophées.
- **SQL de référence** : `supabase/sql/2026-10-21-moderation-rgpd-echanges.sql`. ⚠️ Le bloc RGPD (fonctions avec `delete`) + les 2 lignes `cron.schedule` doivent être collés une fois dans Supabase → SQL Editor : l'outil MCP refuse les instructions destructrices sans confirmation humaine.

## Trophées honnêtes, forum en sections, blog (ajout 22/10)
- **Compteurs en base** : table `stats(user_id,k,n,nd,nw,d,w)` + `bump(k,n)` (plafonds par jour, anti-triche) + `my_stats()`. `game.js` n'utilise plus `localStorage` dès qu'on est connecté (`Game.init({bump})`, `Game.setStats()`), le local ne sert plus qu'au mode invité et à la célébration des nouveaux trophées.
- **Anti-aller-retour** : `collection.since` (trigger `collection_since`) ; une carte ne compte pour les trophées et l'XP qu'après `Game.STABLE_DAYS` = 7 jours. Le classeur affiche « ⏳ n carte(s) en attente ».
- **Série de jours côté serveur** : `profiles.streak` / `streak_best` via `my_visit()` (remplace `touch_me()`, dont le type de retour ne pouvait plus changer).
- **Trophées vivants** : ils restent recalculés à chaque visite ; `profiles.badges` est resynchronisé. Bouton « Remettre ses trophées à zéro » (`admin_reset_stats`) dans les signalements. Badges/XP des 2 comptes existants remis à zéro le 22/10.
- **Masquage des coordonnées** : `mask_contacts()` + `safe_words` (noms de Pokémon, extensions, raretés, vocabulaire courant, reconstruits par `rebuild_safe_words()`). Les posts sont **masqués** (`posts.body`), l'original reste dans `posts.body_raw` (colonne révoquée pour les membres, lisible par la modération via `admin_reports`). La messagerie privée et les annonces restent **bloquantes**.
- **Forum en 5 sections** : libre, recherche, idees (avec votes `post_votes` → `posts.votes`), presentation, blog. `posts.section`, `posts.title` (propositions).
- **Blog** : table `blog`, page `#/blog` + `#/blog/<slug>`, rendu markdown maison (`md()` dans app.js), commentaires = `posts` avec `blog_id` (section blog). Onglet **Blog** dans la modération : générer / publier / dépublier / modifier / corbeille (`admin_blog`).
- **Edge function `blog`** (`/generate`, verify_jwt off) : rassemble les vraies données (hausses de cote, dernière extension, activité), rédige avec Gemini puis Groq en secours, **sans clé IA écrit quand même** un article factuel. Toujours en brouillon. Cron `blog-weekly` lundi 6 h 13 UTC. Premier brouillon créé le 22/10 (version « maison », clé Gemini encore absente).
- **SQL de référence** : `supabase/sql/2026-10-22-trophees-forum-blog.sql`.
- Forum : chacun peut **modifier son propre message** (`posts.edited_at`, policy update + trigger `posts_mask_update` qui remasque, recalcule `votes` depuis `post_votes` et gèle user_id/section/blog_id/created_at). L'original d'avant correction n'est pas conservé : `body_raw` suit la dernière version.
- Messages du forum : limite portée à **2 000 caractères** (`posts_body_check`), champs à 1900 et troncature dans `posts_before_insert` après masquage (le masquage peut rallonger le texte).

## Lancement (ajout 28/10)
- `LANCEMENT.md` : kit prêt à copier (invitations, posts Facebook/Discord, scripts TikTok, discours boutique, réponses aux objections, calendrier 6 semaines, interdits).
- Table `shops` + `admin_shops(action,id,patch)` : page publique `#/boutiques` (lien dans le pied de page) et onglet **Boutiques** dans la modération pour ajouter / masquer.
- État au 28/10 : `payments_live = true` mais clés Stripe encore en test ; `rgpd_purge` et les crons `rgpd-purge` / `refunds` **toujours pas installés** (fichier SQL du 21/10 à coller) ; 0 annonce active ; 2 brouillons de blog à publier.

## Cotes par état, photos multiples (ajout 01/11)
- **Fourchette par état** : `condPrice(p, k)` + `condTable()` (NM ×1, EX ×0.85, GD ×0.65, PL ×0.4) sur la fiche de cote et l'annonce. La cote publiée = Near Mint.
- **Cartes sans cote ni visuel** : `cardRef(c)` cherche dans les autres langues (cache `langVersions`). JP : 12 992 / 13 006 sans cote, 70 % sans image → on affiche la cote EN à titre indicatif et le visuel d'une autre langue, toujours annoncé.
- **Avertissements** : objet `DISC` + `disc(...)` (cote, etat, deal, auth, ship, ja), placés sur la fiche de cote, l'annonce, l'achat et le guide. Guide : 6 sections « bien utiliser » (état, cote, pièges, réception, bonnes manières, données).
- **Photos d'annonce** : `listings.photos text[]`, `photo_quota` (3 par défaut), `photos_paid_at`, `photos_session` ; trigger `listings_photos` (quota gelé hors déblocage, `photo_path` = première photo) ; `photos_unlocked(listing, session)` via le webhook Stripe (route `payments/photos`, `settings.extra_photos_price` 0,99 € / `extra_photos_count` 5) ; `photos_free_unlock(listing)` pour la modération. Front : galerie sur l'annonce, `photosModal()` depuis Compte (ajout / retrait / achat).

## Scanner : temps maîtrisé et vraies mesures (ajout 11/11)
- **Budget de temps** (`app.js`) : `SCAN_BUDGET` 40 s par carte, `AI_BUDGET` 22 s pour l'IA, `race()` sur chaque étape. Au-delà : `how.t = 'stop'`, on rend la main (« Abandon au bout de X s ») au lieu de bloquer. L'OCR (le plus lent) n'est tenté que s'il reste 10 s.
- **Page de classeur** : 3 cases traitées en parallèle (3 `worker()`), compteur `done/total` avec chrono, durée affichée sur chaque case.
- **Échelle de modèles IA** (`supabase/functions/identify`) : meilleur d'abord — `gemini-2.5-pro`, puis `2.5-flash`, `flash-latest`, `2.5-flash-lite`, `flash-lite-latest`, puis Groq, puis Mistral. Mémoire des modèles fatigués (`cool` Map) : 429 → 10 min de repos, 404/400 → 12 h, panne/lenteur → 1 min. `AI_CALL_MS` (11 s) par tentative, `AI_TOTAL_MS` (26 s) au total, via `AbortController`. La réponse renvoie `model` et `ms`.
- **Mesures réelles** : table `scan_stats(user_id, src, ms, ok, model, lang)` remplie à chaque scan d'un membre connecté, RPC `scan_perf()` (médiane, p90, max, modèle le plus fréquent sur 14 jours) et onglet **Scanner** dans la modération. Les durées s'affichent aussi sur la fiche de scan.

## Visuels JP/CN, classeur et langues (ajout 12/11)
- **Chinois** : le catalogue a déjà `zh-cn` (877 cartes) et `zh-tw` (7 436) ; le front connaît 9 langues (`LANGS`, `ALL_LANGS`, `lcode()` → JP/TW/CN) et les préfixes d'identifiant à deux segments (`/^[a-z]{2}(?:-[a-z]{2})?:/`).
- **Visuels manquants** : TCGdex n'a aucune image pour une bonne partie des séries JP/CN (mesuré : 9 110 JP, 6 167 CN). Les illustrations viennent désormais de la page publique de chaque série sur Limitless : `cards.image_url` (adresse complète) lue par `artUrl(c, big)` côté front. Edge function **`art-fill`** (`art_todo` / `art_apply`), cron `art-fill` toutes les 10 min, 8 séries par passage, re-vérification au bout de 30 jours. 1 981 visuels récupérés au premier passage ; `sets.art_filled_at` / `art_found` tracent le travail.
  ⚠️ Ces images sont servies par le CDN de Limitless : à surveiller (politesse + fragilité). Voir A-FAIRE pour la demande d'autorisation.
- **Ouverture du classeur** : `playBinderOpening()` pose la couverture animée (logo + anneaux) sur `<body>` à chaque entrée dans le classeur, donc elle couvre aussi le temps de chargement.
- **Cote partout** : `cardInfoModal` (fiche carte) donne cote, fourchette par état et historique ; accessible depuis le classeur, le diaporama (bouton « Fiche et cote détaillées ») et la recherche par nom (bouton de cote sur chaque vignette).
- **Langue systématique** : `langChipsAll()` affiche les 9 langues partout (scan et fiche carte) ; celles absentes du catalogue sont grisées. Sur la fiche, choisir une langue ouvre directement cette version.

## Mémoire du scanner de page (ajout 12/11)
- Avant : `splitPage` fabriquait les 9 cases en 900×1257 d'un coup (~160 Mo de toiles) + la photo d'origine → plantages « mémoire insuffisante » sur mobile.
- Maintenant : `splitPage` renvoie un objet **paresseux** (`cell(i)`, `peek(i)`, `close()`), la photo est réduite à la décompression (2600 px, 1800 px si `deviceMemory < 4`), les cases font 700×978 (520 sur petit appareil) et sont **libérées après usage** (`freeCanvas`). 2 fils au lieu de 3 sur les appareils serrés, image d'IA libérée dès l'envoi.
- Si une case échoue quand même faute de mémoire, le message propose un format 2×2 / 2×3. `scan_stats` enregistre aussi le pic mémoire quand le navigateur le donne.

## Prochaines tâches techniques
1. Régler les seuils d'authenticité (attendre les scores de l'utilisateur, étape 4 d'A-FAIRE).
2. Remplir `LEGAL` en haut de `legal.js` (nom, SIRET, adresse, e-mail, médiateur).
4. Après la bêta : passer `settings.trade_fee` à 0.99 (le paiement Stripe de ces frais est codé). Export DAC7.
5. Coller le bloc RGPD du fichier `supabase/sql/2026-10-21-moderation-rgpd-echanges.sql` (purge + crons).
6. Reste de `CONCURRENCE.md` : alertes e-mail sur la liste de souhaits (attend un domaine + Resend).
7. Plus tard : nom de domaine + Resend, renommer le projet Vercel.

## Pièges connus
- Le conteneur n'a pas de réseau sortant sauf GitHub → passer par les outils MCP et `pg_net` en SQL.
- Vercel : sans `rootDirectory`, 404.
- PostgREST limite à 1000 lignes → paginer.
- Cartes JP : noms FR via `pokemon_names` et `name_fr` des sets.
- Commits : auteur woirinalex178 <woirinalex178@gmail.com>, pas d'identifiant de modèle.


## 13 nov. — cotes croisées, coréen, visuels Scrydex (v47)
- **Cotes** : colonnes `price_trend/avg30/avg7/low/usd/alt/basis` sur `cards`, RPC `price_apply`. Deux marchés (Cardmarket + TCGplayer, tous deux via TCGdex). L'appli affiche la valeur retenue, sa date, et signale un écart > 30 %. Les cartes **japonaises** ont désormais leur cote. pokemontcg.io reste instable (502) : non branché.
- **Coréen** : `ko_mirror()` reconstruit les séries coréennes à partir des japonaises (mêmes codes, mêmes numéros), noms via `pokemon_names.ko` (PokéAPI). Cron hebdo `ko-mirror`. Visuel = version japonaise. Pas de cote coréenne.
- **Visuels** : `art-fill` v3 lit Scrydex (`scrydex.com/pokemon/expansions/x/{id}`) puis Limitless. Correspondances manuelles dans `set_alias.scrydex`. `sets.art_v` : monter `V` dans la fonction relance les séries incomplètes.
  Sans source à ce jour : McDonald's **français** 2018 et 2019 (40 cartes, séries propres à la France), My First Battle, séries chinoises SC*.
- **Langue au scan** : `card_in_lang()` + départage par la photo (`rank`). Les 10 langues sont toujours proposées.
- Piège MCP : `execute_sql` avec DELETE bloque en attente de confirmation → n'utiliser que SELECT/UPDATE…WHERE.

## 14 nov. — forum, audit
- **Source de vérité** : la production est déployée depuis la branche `claude/relaxed-galileo-u5yzct` (déploiements Vercel manuels, cible production). La branche `claude/pokemon-cards-marketplace-wiwxqw` est ancienne : ne plus y travailler.
  ⚠️ Le 15/11 à 13 h 37 (UTC), la session Gazette a déployé `claude/kind-ritchie-xx2ouo` (bâtie sur l'ancienne branche) : le site a perdu forum, classeur, cotes et scan récents. Rétabli le 15/11 ; son travail (fonction `blog`, migrations, notes) est rapatrié ici et `#/journal` est un alias de la page Blog (`journal.js` non repris : doublon). **Avant tout déploiement : vérifier la branche.**
- **Choix de l'IA au scan** (`ai-pick.js`, testé par `node .github/scripts/test-ai-pick.mjs`) : la carte de l'IA = même **nom** + même **numéro** + même **langue** que la lecture (un numéro seul ne suffit plus : 030/067 existe dans dix séries). Elle passe en tête avec le badge « 🤖 Choix de l'IA » (carte seule, rafale, chaque case de page) et s'ouvre d'office si elle est unique. Sinon une case « Choix de l'IA » montre la lecture ; la ligne « Lu par l'IA » est un bouton. Si le serveur ne trouve pas la carte exacte, l'appli cherche ce que l'IA a lu dans tout le catalogue (`aiCandidates`). La langue imprimée lue par l'IA n'est plus écrasée par la langue de la page.
- **Forum** : `posts.parent_id` (réponses), `replies`, `last_at`, `last_user`, `card_id` (vitrine), `pinned`. Triggers `posts_thread_bi/ai/bu`, RPC `forum_overview`. Rubriques : presentation, vitrine, recherche, libre, idees, blog. Routes `#/forum`, `#/forum/<rubrique>`, `#/forum/t/<id>`.
- **Trophées forum** : compteurs `f_*` calculés dans `my_stats()` (en base, anti-triche).
- **Audit corrigé** : contrôle visuel (plus « authentification »), Stripe idempotent, accord IA + `ai_hits`, confidentialité, Permissions-Policy.
- **Encore à coller par le propriétaire** : `supabase/sql/2026-10-21-moderation-rgpd-echanges.sql` (purge RGPD + remboursements automatiques). Les DELETE bloquent l'outil MCP.
- **PikaQian** : fonction `pikaqian`, état dans `pq_state`, cron toutes les 3 min + relecture le 2 du mois. Quota 500 demandes/mois.


<!-- Rapatrié depuis la branche claude/kind-ritchie-xx2ouo (session Gazette, 14-15/11) -->
## Publications automatiques — « La Gazette » (ajout 14/11)
Un seul moteur alimente tous les canaux. **Une ligne de `blog` = une publication déclinée.**

```
lundi 5h41  pg_cron `gazette-learn`  → blog/learn    : note les publications passées, écrit 3 enseignements dans `content_learn`
lundi 6h13  pg_cron `blog-weekly`    → blog/generate : faits réels + mémoire → IA → article + forum + FB + IG + script TikTok
                                                        auto-contrôle `contact_violation()`, 1 reprise, sinon version « maison »
                                                        → `blog` status=draft + jeton `k` à usage unique
                                        appelle n8n `sc-gazette-valider` → UN mail Brevo « Publier / Jeter »
clic Publier → blog/approve?id&k     : status=published · fil du forum signé `LaGazette` (épinglé, `posts.blog_id`) 
                                        → appelle n8n `sc-gazette-reseaux` → Facebook + Instagram
```

- **Edge function `blog`** (`supabase/functions/blog/index.ts`, verify_jwt off) : `/generate`, `/approve`, `/reject`, `/learn`, `/pending`.
  `/approve` et `/reject` ne sont pas protégés par le jeton cron mais par `blog.k`, aléatoire et à usage unique (lien du mail).
- **Colonnes ajoutées à `blog`** : `forum_body`, `fb`, `ig`, `tiktok`, `k`, `post_id`, `social_at`, `social_log`, `score`, `reviewed_at`.
- **Table `content_learn`** : mémoire de la boucle (lesson, weight, evidence), 30 lignes max, relue par le prompt.
- **RPC `gazette_movers(limit)`** : cartes dont la cote a vraiment bougé. Garde-fous indispensables — le fournisseur sort des
  valeurs aberrantes (171 cartes pile à −80 %, des +4947 % sur des cotes de départ à 5 €). Retenu : cote et cote précédente ≥ 2 €,
  mouvement ≥ 0,50 €, variation entre 8 % et 40 %, relevé < 21 jours, une ligne par nom de carte.
- **RPC `gazette_id()`** : compte robot `LaGazette` (pseudo sans espace : `profiles_pseudo_check`). Recrée le profil s'il manque.
- **n8n** workflow `StcinxUjfXgoNGIQ` « 🃏 SHARING CARDS — La Gazette » (actif) : 2 webhooks (`sc-gazette-valider`,
  `sc-gazette-reseaux`), mail via l'identifiant Brevo existant, 4 nœuds Facebook/Instagram **grisés** jusqu'à la Page + le jeton.
- **Coût : 0 €** (Gemini gratuit, Groq en secours, Brevo 300 mails/jour, n8n sur le VPS déjà en place).

### Le journal du site (ajout 14/11)
`blog` existait depuis octobre, **mais aucune page ne l'affichait** : les articles étaient écrits dans le vide,
et le lien que la Gazette posait sur Facebook ne menait nulle part. C'est réparé.
- Route **`#/journal`** (liste) et **`#/journal/<slug>`** (article), fichier `journal.js` (rendu + markdown
  minimal : `##`, `###`, listes, `**gras**`, `*italique*`, `![image](url)`, liens — tout est échappé avant mise en forme).
- Lien dans la navigation, styles `.jr-*` en fin de `style.css`, `sw.js` passé en `tdd-v29`.
- RPC `blog_view(slug)` : compteur de lectures. **Sans lui la boucle d'amélioration notait à l'aveugle**,
  `views` restant à 0.
- Trigger `blog_cover_bi` : un article sans illustration reçoit l'image de la carte vedette de la semaine
  (convention TCGdex `<image>/high.webp`), sinon le visuel du site.
- Trois articles de fond écrits et publiés le 14/11 (Règne Delta, grille d'état NM/EX/GD/PL, six réflexes
  d'échange), chacun avec son fil de forum. Le filtre `contact_violation` a refusé le premier essai : le mot
  **« signal »** est dans la liste noire (« signal d'alerte »). Bon rappel que les textes du forum doivent
  éviter aussi : tel, numero, fb, snap, rib, signal.

### Vidéo — YouTube (ajout 14/11)
La Gazette ne refait pas de chaîne vidéo : elle **appelle celle qui existe**, `LnHApbawsIE4dw70`
« 🎬 Shorts — Faits racontés (Pexels + voix off) », 39 nœuds déjà éprouvés (TTS Google, sous-titres ASS
calés au dixième de seconde, ducking de la musique, loudnorm en deux passes, upload YouTube **en privé**).

Deux retouches chirurgicales seulement, le comportement d'origine est intact :
- nœud **« Appel depuis la Gazette »** (`executeWorkflowTrigger`) → « Preparer le dossier » ;
- `Choisir le theme` accepte un `domaine` injecté ; sans appel extérieur, la rotation habituelle reprend
  (la référence au nœud échoue, on retombe dans le `catch`) ;
- `Preparer le montage` ajoute le lien du site à la description YouTube quand l'appel vient de nous.

Côté Gazette (`StcinxUjfXgoNGIQ`) : « Réglages Sharing Cards » → **« Sujet de la vidéo »** → **« Lancer la
vidéo (YouTube) »** (`waitForSubWorkflow: false`, le montage prend plusieurs minutes). Le domaine injecté est
*« les cartes Pokémon à collectionner : rareté, cotes, contrefaçons, état et conservation »* : l'agent éditorial
y cherche un fait qui corrige une idée reçue, le **vérifie dans une encyclopédie**, puis écrit le script.
Ce n'est donc pas un résumé des cotes mais un Short qui tient tout seul — c'est ce qui marche sur YouTube.

**TikTok et Instagram Reels restent manuels** : aucune API gratuite ne publie dessus (la chaîne
`EFZy3OZHCzikCqQS` existe mais finit par un envoi par mail, pas par une publication). La même vidéo verticale
sert aux trois. Piste : Reels est publiable via l'API Graph, à faire après la Page Facebook.

### Vidéos illustrées par les vraies cartes (16/11)
Le workflow Shorts tournait avec des plans d'archive sans rapport avec le sujet. Désormais, quand l'appel
vient de la Gazette, **les plans sont fabriqués à partir des cartes de l'article** :
- la fonction `blog` envoie `images[]` (couverture + illustrations du corps) dans `sc-gazette-reseaux` ;
- « Réglages Sharing Cards » et « Sujet de la vidéo » les transmettent au workflow `LnHApbawsIE4dw70` ;
- `Choisir le theme` les passe plus loin, `Preparer le montage` remplace les `wget` de clips par, pour
  chaque plan : téléchargement de la carte puis `ffmpeg -loop 1 … zoompan` vers un mp4 vertical 1080x1920
  de la durée voulue (+0,4 s de marge pour les fondus). Sans images fournies, l'ancien chemin reprend tel quel.
- ffmpeg reconnaît le format au contenu : l'extension du fichier téléchargé n'a pas d'importance
  (les couvertures sont tantôt `.webp`, tantôt `.jpg`).
Essai du 16/11 : 37 nœuds, 12 min, `short.mp4` 1080x1920 h264+aac de 29,4 s, 5,6 Mo, envoyé en privé.

### Comptes sociaux et aiguillage YouTube (16/11)
- Chaîne YouTube dédiée **Sharing Cards** `UC5MxlsPbgQULOajb-NLQzCg`, identifiant n8n `sPciQswHm7BZKqO6`
  « Youtube - sharing cards ». Le compte Google de la chaîne diffère de celui qui porte l'application :
  il a fallu l'ajouter en **utilisateur test** de l'écran de consentement, et autoriser l'URI de retour
  `https://n8n.clairargent.fr/rest/oauth2-credential/callback` sur le client OAuth (erreur `redirect_uri_mismatch`).
- Dans `LnHApbawsIE4dw70`, nœud **« Vidéo Sharing Cards ? »** entre « Charger la video » et l'envoi :
  `origine === 'sharing-cards'` part sur la nouvelle chaîne (catégorie 20, Gaming), tout le reste suit
  le chemin d'origine. Penser à **republier** après chaque modification (brouillon ≠ version publiée).
- Autres comptes ouverts : X `@Sharing_Cards`, TikTok `@sharing_cards`, Threads `@sharing_cards`.
  État des API au 16/11 : **X n'a plus de palier gratuit** pour les nouveaux comptes depuis février 2026
  (environ 0,20 $ par publication contenant un lien) ; **Threads est gratuite** mais demande un jeton
  dédié sur l'application Meta ; **TikTok** exige une revue d'application, donc publication manuelle.

### Répartition par canal (arrêtée le 16/11)
| Canal | Format | Qui publie |
|---|---|---|
| Site (blog) + forum | article long illustré | automatique |
| Facebook, Instagram | image + texte | automatique |
| YouTube (chaîne Sharing Cards) | vidéo verticale | automatique, en privé |
| TikTok | la même vidéo | à la main |
| X, Threads | texte court + image | à la main |

- Colonnes `blog.x` et `blog.threads` : chaque réseau a **sa** version, recopier le même texte partout
  est pénalisé par les plateformes. Les deux arrivent dans le mail de validation, prêtes à coller.
- La vidéo finie est **envoyée par mail** (nœud « Envoyer la vidéo (TikTok, Reels) », identifiant Gmail
  `d6RUrGTG2afQJob7`) pour servir à TikTok et, de temps en temps, aux Reels Facebook et Instagram.
  Reposter le même fichier sur des plateformes différentes ne pose pas de problème ; c'est le répéter
  à l'identique **sur une même** plateforme qui est pénalisé.
- X : pas de reprise prévue tant que le palier gratuit n'existe plus. Threads : à brancher plus tard,
  l'occasion idéale étant le prochain renouvellement du jeton Facebook.

### Points de vigilance
- `GEMINI_API_KEY` **absente** : `ai_hits` est à 0, tout a été rédigé par le moteur de secours. C'est le seul verrou qui sépare
  d'un rendu vraiment pro (étape 1 ter d'`A-FAIRE.md`).
- Trigger `blog_slug_bi` (slug unique en cas de double rédaction le même jour) : **migration en attente de confirmation**.
- **Noms de modèles Gemini : ils expirent.** Le 15/11/2026, `gemini-2.0-flash` et `gemini-2.0-flash-lite`
  répondaient `404 : no longer available`, Google renvoyant vers `gemini-3.8-flash` / `gemini-3.5-flash-lite`.
  La Gazette retombait donc sur son moteur de secours alors que la clé était bonne. Le code vise maintenant
  `gemini-flash-latest` d'abord (alias qui suit les sorties). **À revérifier si `source` repasse à « maison ».**
- Le workflow n8n `LnHApbawsIE4dw70` utilise peut-être encore d'anciens noms de modèles : à contrôler.
- **TTS Google en panne (403)** : `texttospeech.googleapis.com` répond `PERMISSION_DENIED / ACCESS_DENIED`.
  Les 3 derniers passages programmés du workflow Shorts ont échoué (13/11 18h, 14/11 6h, 14/11 18h) : **aucune
  vidéo ne se monte plus**, et ce depuis avant la Gazette. À débloquer dans Google Cloud (étape 7 bis d'`A-FAIRE.md`).
  Sans carte bancaire, l'alternative est le TTS de Gemini, mais son palier gratuit (3 requêtes/min, 15/jour)
  ne tient pas : la chaîne appelle le TTS une fois par phrase pour mesurer chaque durée de sous-titre.
- Le modèle principal du workflow Shorts, `gemini-flash-latest`, échoue (`fetch failed`) : seul le modèle de
  secours répond, ce qui fait durer l'agent éditorial 5 minutes au lieu de quelques secondes. À revoir.
- Instagram refuse une publication sans image : à défaut de `blog.cover`, le moteur envoie `img/og.jpg`. Un visuel par article
  serait mieux (piste : la carte vedette via la fonction `img`, à arbitrer côté droits Nintendo).


### Piège n8n : brouillon ≠ version publiée (15/11)
n8n 2.x garde un **brouillon** et une **version publiée**. Les modifications faites par l'API atterrissent
dans le brouillon : un workflow appelé comme sous-workflow continue de tourner sur son ancienne version, et
l'appel échoue **en silence** (le nœud `executeWorkflow` affiche « réussi » parce qu'avec
`waitForSubWorkflow: false` il renvoie son entrée sans attendre).
Le symptôme : aucune exécution du sous-workflow, aucune erreur nulle part.
Le diagnostic qui le révèle : retirer `onError: continueRegularOutput` — n8n répond alors
*« references workflow ... which is not published »*.
**Pour publier** un workflow modifié par l'API : `n8n_update_partial_workflow` avec
`deactivateWorkflow` puis `activateWorkflow`. À refaire après chaque modification d'un workflow
appelé par un autre.


## 5 déc. — promos, variantes, McDonald's 2026
- **Promos** : table `tp_groups` (groupe TCGplayer → série du catalogue, ou nouvelle série `en:tcp-*`), `promo_apply()` (relie, ajoute, cote). 20 séries créées (Prize Pack, Trick or Trade, Jumbo, Championnats…), 5 350 cartes. Promos MEP/SV/SWSH/SM/XY complétées en français depuis l'anglais (`fr_name()` traduit « Mega X ex » → « Méga-X ex »).
- **Variantes** : `cards.variant` ('reverse' | 'ed1'), `base_id`, `tp_sub`. `variants_build()` crée les lignes (en + fr). Les cotes reverse = colonnes « -holo » de Cardmarket ou « Reverse Holofoil » de TCGplayer ; 1re édition = TCGplayer.
- **Correction** : les colonnes « -holo » de Cardmarket sont le prix du reverse, plus celui de la carte holo (sync-cards v17 + market_apply corrigés).
- `my_progress()` et les trophées ignorent les variantes pour le % de série.
- McDonald's 2026 : `en:2026mcd` / `fr:2026mcd`.
- Base : ~310 Mo / 500 Mo gratuits.

## 11 déc. 2026 — audit utilisateur (v58)
- Test « utilisateur lambda » sous Playwright (compte testeur.audit@example.com, profil test). Rapport : grilles qui débordaient, connexion sans profil, recherche rigide, offres, forum.
- Corrigé : grilles `minmax(0,1fr)` + `html{overflow-x:clip}` ; connexion → Compte si profil manquant ; `search_cards` v3 (tirets/espaces, « nom + numéro », « 136/189 », nom anglais → français, tri pertinence puis cote, 60 résultats) ; barre de recherche sur l'accueil ; série et mode catalogue retenus (localStorage `tdd_set`, sessionStorage `b_mode`) ; avertissement d'échange déséquilibré ; Offres › Envoyées après envoi ; statuts traduits ; suppression de message confirmée ; e-mail gardé entre Créer/Se connecter ; formulaire Poser (bouton « Utiliser ce prix ») ; trophée Première carte immédiat ; `mask_contacts` ne masque plus les sigles (NM, EX…) + mots TCG dans `safe_words` ; index `cards_lang_top` ; `scan_match` sans variantes.
- Cotes KO / ZH : reprise de la même carte japonaise (`price_basis='equiv'`, `price_src='equiv-ja'`), cron quotidien `equiv-apply` (6:10). ZH-CN : seules 828 cartes ont un équivalent JA.
- Environnement cloud « avatar-prof » créé (réseau : site, Supabase, tcgdex, CDN visuels) pour les tests navigateur.
- v59 : frais acheteur minimum `settings.buyer_min` (0,99 €) et montant minimum `settings.min_cash` (1 €), appliqués dans `offers_before_insert` et affichés dans l'appli. Stripe (cartes EEE standard) : 1,5 % + 0,25 € ; premium/pro plus cher ; Connect : frais par compte actif et par virement à vérifier sur la page Connect FR.
- v60 : nouveaux tarifs (acheteur 0,70 € + 4 %, min 0,99 € ; échange 0,99 € par membre, CGV mises à jour) ; catalogue compact (sélecteurs côte à côte, ligne résumé, stats repliées dans `<details>` mémorisé `dash_open`).
- v61 : `artPicker` cherche aussi la même carte dans les autres langues (`langVersions`) et le même Pokémon dans les autres séries (`search_cards`) ; disponible dans la fiche carte (classeur/catalogue) quand le visuel manque, pas seulement au scan.
- v62 : bug corrigé — `showScan` écrasait l'image_url (Limitless/Scrydex) des cartes sans `image` ni cote par « Visuel non disponible » (test `!c.image` → `!artUrl(c)`). `artPicker` : image de la carte reconnue (`scanState.origin`) proposée en un bouton « Même dessin : utiliser cette image », autres choix repliés ; jamais proposé si la carte a déjà son image. Scanner : en-têtes COOP/COEP (credentialless) pour le wasm multi-cœurs + tour de chauffe du modèle.
- Index de reconnaissance : `build-index.mjs` prend aussi `image_url` (Limitless, Scrydex…), clés zh-tw/zh-cn corrigées, sans variantes ; workflow `card-index.yml` déclenché sur la branche de prod (l'index datait du 5 oct., 23 928 dessins).

## 12 déc. soir — v63 : nouvel index (42 540 groupes, dessins identiques fusionnés « a|b »)
- Contrôle : cartes TCGdex 84,4 % / 97,2 % (= octobre) ; cartes à image externe (JA/CN/promos) 39 % / 82 % (avant : absentes).
- Image externe seule → « sûr » exige un écart ≥ 0,09 (sinon IA). report.json sépare tcgdex / ext.

## 25 déc. — v64 : énergies de base
- SQL `energy_type(name)` (9 types, toutes langues) + RPC `energy_versions(type, lang)` (tri par date de série, symbole de série).
- Scan d'une énergie de base : panneau « ⚡ N éditions se ressemblent » avec image + symbole + n° + année ; un toucher = la bonne édition.
- identify() : si les 3 meilleures sont des énergies du même type → réponse immédiate (pas d'appel IA), l'édition se choisit à l'écran.
- v65/66 : catalogue « ⚡ Énergies » (option en tête du choix d'extension + bouton ⚡ Énergies) : 9 types, tous les designs, rangés par année, ajout +/− ; scan : liste d'énergies → choix d'édition direct.
