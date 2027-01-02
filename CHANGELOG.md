# Changelog

What each release changed for you, newest first. Each line is a commit's summary, linked to its full description and diff.

## 1.0.18 - 2027-01-02

### Fixes

- Take `s.r.l`, `s.p.a` or `b.v` in lowercase behind a company's name in `BLOCK_COMPANIES`, as in `Example Hosting, s.r.l`. It was refused as a wrong setting, and then every visitor got in ([`a1937aa`](https://github.com/internetdata/cloudfront-plugin/commit/a1937aa829c67aabade8f73dd91c6812a37595a5))
- Check the visitor at more spellings of a path out of `/assets`, such as `/assets/img..%E9/admin` and `/assets/img..%00x` ([`aad1af2`](https://github.com/internetdata/cloudfront-plugin/commit/aad1af2b63b5ede90fa33e7f7f1842c3339fda8e))

## 1.0.17 - 2027-01-02

### Fixes

- Check the visitor at a path such as `/assets../admin` when `/assets` is allowed. A server that puts a folder in the prefix's place could open a folder beside it with no check ([`f11d0f9`](https://github.com/internetdata/cloudfront-plugin/commit/f11d0f97a9440e96ba232ebd8b091c436153267d), [`300ffd1`](https://github.com/internetdata/cloudfront-plugin/commit/300ffd182bab6042ffbf38763fd7ee1d725111ea))
- After an allowed prefix that ends in a dot, check the visitor where a server could stop reading the path behind a space or a stray byte too ([`f11d0f9`](https://github.com/internetdata/cloudfront-plugin/commit/f11d0f97a9440e96ba232ebd8b091c436153267d))

## 1.0.16 - 2027-01-01

### Fixes

- Check the visitor when an allowed prefix ends in a dot and the server can stop reading the path there. ([`9e1cf9b`](https://github.com/internetdata/cloudfront-plugin/commit/9e1cf9b627bcec6679bfc3f6239ef9c16d4c602f))
- File names that start with a dot and a space still match, even with a percent sign in the name ([`56a10c1`](https://github.com/internetdata/cloudfront-plugin/commit/56a10c1e0ba4f7a0c8f6673e578b8960d0b432d9))

## 1.0.15 - 2026-12-31

### Fixes

- Check visitors when the server can strip an allowed prefix using `X-Script-Name` ([`4253388`](https://github.com/internetdata/cloudfront-plugin/commit/4253388f415450f4bf66157ea6870dfdbd79851d))
- Check the last part of an allowed prefix for a dot even when it is encoded, without looking up ordinary files deeper in that folder ([`4253388`](https://github.com/internetdata/cloudfront-plugin/commit/4253388f415450f4bf66157ea6870dfdbd79851d))

## 1.0.14 - 2026-12-31

### Fixes

- Check the visitor when a header can send a request for an allowed path to a different page. An address you allowed still gets through ([`0970867`](https://github.com/internetdata/cloudfront-plugin/commit/097086761dae7e46e204a70753761baae3e4c60b))
- Check more paths that can leave an allowed directory and leave file names with a dot beside an emoji alone ([`0970867`](https://github.com/internetdata/cloudfront-plugin/commit/097086761dae7e46e204a70753761baae3e4c60b))

## 1.0.13 - 2026-12-31

### Fixes

- Look up more paths that can step out of `ALLOW_PATHS`, such as `/webhooks/.%C2.%E9admin` and `/webhooks/%c0%ae%c0%ae%c0%c0admin` ([`7223915`](https://github.com/internetdata/cloudfront-plugin/commit/7223915b1bb6c92c1866132181cf7e3923b33d64), [`a98362a`](https://github.com/internetdata/cloudfront-plugin/commit/a98362a6129ab04b4e9d916bcf88c72fc5ff14f3))
- Leave names such as `%8A.%8A.%8Akoda.pdf` alone under `ALLOW_PATHS`, where every initial is an accent in an old encoding ([`7223915`](https://github.com/internetdata/cloudfront-plugin/commit/7223915b1bb6c92c1866132181cf7e3923b33d64))

## 1.0.12 - 2026-12-30

### Fixes

- Check a visitor whose path under `ALLOW_PATHS` is more than some 100,000 characters long. The check failed on one, so whoever sent it got in ([`500b7b4`](https://github.com/internetdata/cloudfront-plugin/commit/500b7b490f667ff97fb850ed02cad0d326a3f9c8))
- Look up more paths that can step out of `ALLOW_PATHS`, such as `/webhooks/%u00c0%ud841%u00ae%u00c0%ud841%u00ae/admin`, and `/files/..%00x` where the allowed path is `/files/.` ([`500b7b4`](https://github.com/internetdata/cloudfront-plugin/commit/500b7b490f667ff97fb850ed02cad0d326a3f9c8), [`dec4d53`](https://github.com/internetdata/cloudfront-plugin/commit/dec4d5325562f9676ff83966ce703cacc8860058))
- Leave names such as `%C9.%C9.%C9tude.pdf` alone under `ALLOW_PATHS`, where every initial is an accent in an old encoding ([`500b7b4`](https://github.com/internetdata/cloudfront-plugin/commit/500b7b490f667ff97fb850ed02cad0d326a3f9c8))
- Stop saying to write the `@` in an `INTERNETDATA_BASE_URL` as `%40`. Where a password holds a slash, that sent your key to another host ([`500b7b4`](https://github.com/internetdata/cloudfront-plugin/commit/500b7b490f667ff97fb850ed02cad0d326a3f9c8))
- Take the InternetData library's 3.11.0, which recognizes more crawlers. It refuses every `INTERNETDATA_BASE_URL` with an `@` past its host, so one with an `@` in its path is a wrong setting now ([`500b7b4`](https://github.com/internetdata/cloudfront-plugin/commit/500b7b490f667ff97fb850ed02cad0d326a3f9c8))

## 1.0.11 - 2026-12-29

### Fixes

- Read any path under `ALLOW_PATHS` in milliseconds. One request with a crafted path could keep the function busy until the platform stopped it ([`6409c31`](https://github.com/internetdata/cloudfront-plugin/commit/6409c31e182660ec9bb378aae012c018c32ac901), [`4bc6097`](https://github.com/internetdata/cloudfront-plugin/commit/4bc609714520ac05904857683916a1a12a47affb))
- Leave long ordinary paths alone under `ALLOW_PATHS`. One past 4096 characters was looked up, such as a signed token, and its visitor could be refused ([`6409c31`](https://github.com/internetdata/cloudfront-plugin/commit/6409c31e182660ec9bb378aae012c018c32ac901), [`4bc6097`](https://github.com/internetdata/cloudfront-plugin/commit/4bc609714520ac05904857683916a1a12a47affb))
- Look up more paths that can step out of `ALLOW_PATHS`, such as `/webhooks/%c0%c0%ae%c0%c0%ae/admin` ([`6409c31`](https://github.com/internetdata/cloudfront-plugin/commit/6409c31e182660ec9bb378aae012c018c32ac901), [`4bc6097`](https://github.com/internetdata/cloudfront-plugin/commit/4bc609714520ac05904857683916a1a12a47affb))
- Take an `INTERNETDATA_BASE_URL` with an `@` in its path wherever the InternetData library takes it. 1.0.10 called every one a wrong setting, and then checked nobody ([`4bc6097`](https://github.com/internetdata/cloudfront-plugin/commit/4bc609714520ac05904857683916a1a12a47affb))
- Take `s.as, example.com; example.net` in `BLOCK_COMPANIES` as the three domains it names ([`4bc6097`](https://github.com/internetdata/cloudfront-plugin/commit/4bc609714520ac05904857683916a1a12a47affb))

## 1.0.10 - 2026-12-29

### Fixes

- Leave ordinary file names alone under `ALLOW_PATHS`. One with a full-width sign, a percent sign or an accent in an old encoding, such as `50％.pdf`, was looked up, and its visitor could be refused ([`018934e`](https://github.com/internetdata/cloudfront-plugin/commit/018934e0561897330174dc50fa948ee5f4837bf8), [`4dcda5d`](https://github.com/internetdata/cloudfront-plugin/commit/4dcda5d1133c30a8118805031aaf112d40b15ae4), [`1a06a43`](https://github.com/internetdata/cloudfront-plugin/commit/1a06a43ba099cbdf74f7d22c24ea6607a2b0bfc3))
- Look up more paths that can step out of `ALLOW_PATHS`, such as `/webhooks/%ef%b8%b0/admin`, and any that is too long or too tangled to read through ([`018934e`](https://github.com/internetdata/cloudfront-plugin/commit/018934e0561897330174dc50fa948ee5f4837bf8), [`4dcda5d`](https://github.com/internetdata/cloudfront-plugin/commit/4dcda5d1133c30a8118805031aaf112d40b15ae4), [`1a06a43`](https://github.com/internetdata/cloudfront-plugin/commit/1a06a43ba099cbdf74f7d22c24ea6607a2b0bfc3))
- Name an `INTERNETDATA_BASE_URL` with an `@` in its path as a wrong setting. The InternetData library refuses one from this version on, and every visitor would have been let through ([`4dcda5d`](https://github.com/internetdata/cloudfront-plugin/commit/4dcda5d1133c30a8118805031aaf112d40b15ae4))
- Take `Example.com, S.R.L;` as one company in `BLOCK_COMPANIES`, as the semicolon after it says ([`4dcda5d`](https://github.com/internetdata/cloudfront-plugin/commit/4dcda5d1133c30a8118805031aaf112d40b15ae4), [`1a06a43`](https://github.com/internetdata/cloudfront-plugin/commit/1a06a43ba099cbdf74f7d22c24ea6607a2b0bfc3))
- Take the InternetData library's 3.10.1, which recognizes three more crawlers ([`018934e`](https://github.com/internetdata/cloudfront-plugin/commit/018934e0561897330174dc50fa948ee5f4837bf8))

## 1.0.9 - 2026-12-28

### Fixes

- Look up more paths that can step out of `ALLOW_PATHS`: ones with a dot or slash encoded twice in part (`/webhooks/..%e0%2580%25afadmin`), in broken UTF-8, or written as a look-alike such as the full-width dot. A visitor you refuse could get in with one on a server that still takes it for one ([`5c94948`](https://github.com/internetdata/cloudfront-plugin/commit/5c94948207cbeba95eb7aaab63cd45ea8f0f8563), [`43f5af5`](https://github.com/internetdata/cloudfront-plugin/commit/43f5af56e502ad44e82fb2760caaeab7045a9abb), [`8ce8af4`](https://github.com/internetdata/cloudfront-plugin/commit/8ce8af44ff55d38d5e7122f0640b15a73a7a3f57))
- Take a domain and a legal form with dots, such as `Example.com, S.R.L`, in `BLOCK_COMPANIES` again. It switched every check off since the last release ([`43f5af5`](https://github.com/internetdata/cloudfront-plugin/commit/43f5af56e502ad44e82fb2760caaeab7045a9abb), [`8ce8af4`](https://github.com/internetdata/cloudfront-plugin/commit/8ce8af44ff55d38d5e7122f0640b15a73a7a3f57))
- Leave `INTERNETDATA_BASE_URL` out of the log when an address with a zone, such as `fe80::1%x`, is answered as a bad request. A visitor can write one where the app runs off its platform ([`5c94948`](https://github.com/internetdata/cloudfront-plugin/commit/5c94948207cbeba95eb7aaab63cd45ea8f0f8563))

## 1.0.8 - 2026-12-28

### Fixes

- Look up every path that can step out of `ALLOW_PATHS`, whatever is written between or in place of its dots. `/webhooks/..%20x`, `/webhooks/%2%00e%2%00e%00x` and `/webhooks/%c0%ae%c0%ae/admin` got past, so a visitor you refuse could get in that way ([`cc1bdc3`](https://github.com/internetdata/cloudfront-plugin/commit/cc1bdc31f63491e6aaae4b5416dda4d8b0d8f94f), [`0ad6b5e`](https://github.com/internetdata/cloudfront-plugin/commit/0ad6b5e1d8c38ac387e224d65ae75b709059e94e))
- Rest the lookups for half a minute when a gateway answers three in a row with a refusal page of its own. Each visitor waited for one ([`cc1bdc3`](https://github.com/internetdata/cloudfront-plugin/commit/cc1bdc31f63491e6aaae4b5416dda4d8b0d8f94f))
- Say in the log when every lookup is answered as a bad request, as with a wrong `INTERNETDATA_BASE_URL`. Nobody was checked and nothing said so ([`0ad6b5e`](https://github.com/internetdata/cloudfront-plugin/commit/0ad6b5e1d8c38ac387e224d65ae75b709059e94e))
- Take a company that ends in a legal form with dots, such as `Example Hosting, S.R.L`, in `BLOCK_COMPANIES`. It switched every check off ([`0ad6b5e`](https://github.com/internetdata/cloudfront-plugin/commit/0ad6b5e1d8c38ac387e224d65ae75b709059e94e))
- End a lookup after 4 seconds at most, so one that fails counts as failed. With a longer `TIMEOUT_MS`, each visitor waited through an outage, and the header left out their address ([`0ad6b5e`](https://github.com/internetdata/cloudfront-plugin/commit/0ad6b5e1d8c38ac387e224d65ae75b709059e94e))

## 1.0.7 - 2026-12-28

### Fixes

- Look up a path that steps out of `ALLOW_PATHS` in front of a `%00`, such as `/webhooks/..%00x`. A server that stops reading there takes it for `/`, and it was taken for one under `/webhooks/` ([`d6bac8b`](https://github.com/internetdata/cloudfront-plugin/commit/d6bac8bf31746a00b67212a603168f5fec76f477), [`734d15a`](https://github.com/internetdata/cloudfront-plugin/commit/734d15a8bab5fa264cec11d9c751c86a56561ffd))
- Cut a name in the `X-InternetData` header only where leaving out the rest isn't enough, and never in the middle of a character. PHP refused the whole header over half of one ([`d6bac8b`](https://github.com/internetdata/cloudfront-plugin/commit/d6bac8bf31746a00b67212a603168f5fec76f477))
- Go on looking visitors up after one lookup is refused by a gateway's own page, where every lookup stopped for half a minute ([`734d15a`](https://github.com/internetdata/cloudfront-plugin/commit/734d15a8bab5fa264cec11d9c751c86a56561ffd))
- Keep a login out of the log when it's written into `INTERNETDATA_BASE_URL` with no `https://` in front ([`734d15a`](https://github.com/internetdata/cloudfront-plugin/commit/734d15a8bab5fa264cec11d9c751c86a56561ffd))

## 1.0.6 - 2026-12-27

### Fixes

- Look up a path that can step out of `ALLOW_PATHS`, such as `/webhooks/..%252Fadmin`, which was taken for one under `/webhooks/`. A visitor you refuse could get in that way ([`a54dd10`](https://github.com/internetdata/cloudfront-plugin/commit/a54dd10033120b2bebb0ffa27ce47d7521986f81), [`e0afe36`](https://github.com/internetdata/cloudfront-plugin/commit/e0afe363aa2b1f189ab6ce2a242682f86a3750c8))
- Log a name in the secret that isn't a setting, such as `ALLOW_PATH`. It did nothing without a word ([`a54dd10`](https://github.com/internetdata/cloudfront-plugin/commit/a54dd10033120b2bebb0ffa27ce47d7521986f81))
- Ask for the secret again after 3 seconds when a new copy of the function can't read it, where everybody got in for 30 ([`a54dd10`](https://github.com/internetdata/cloudfront-plugin/commit/a54dd10033120b2bebb0ffa27ce47d7521986f81))
- Ask a visitor no answer came for to try again in a minute, where `FAIL_CLOSED` showed them your `BLOCK_MESSAGE` ([`a54dd10`](https://github.com/internetdata/cloudfront-plugin/commit/a54dd10033120b2bebb0ffa27ce47d7521986f81))
- Stop holding each request for another refusal once your key is refused or your quota is used up. The API is asked again every half minute ([`a54dd10`](https://github.com/internetdata/cloudfront-plugin/commit/a54dd10033120b2bebb0ffa27ce47d7521986f81))
- Send a lookup once more when its connection had closed while the platform kept the code paused ([`a54dd10`](https://github.com/internetdata/cloudfront-plugin/commit/a54dd10033120b2bebb0ffa27ce47d7521986f81))
- Leave `/webhooks/group%2Fproject` alone with `ALLOW_PATHS=/webhooks/`, since it steps out of nothing ([`a54dd10`](https://github.com/internetdata/cloudfront-plugin/commit/a54dd10033120b2bebb0ffa27ce47d7521986f81))
- Keep the `X-InternetData` header within 7,000 characters when a name in it is very long ([`a54dd10`](https://github.com/internetdata/cloudfront-plugin/commit/a54dd10033120b2bebb0ffa27ce47d7521986f81), [`e0afe36`](https://github.com/internetdata/cloudfront-plugin/commit/e0afe363aa2b1f189ab6ce2a242682f86a3750c8))

## 1.0.5 - 2026-12-27

### Fixes

- Say in the log when `BLOCK_COMPANIES` reads names with only commas between them, such as `Example Inc, Acme Inc`, as one company. Put a semicolon between two ([`b5e8377`](https://github.com/internetdata/cloudfront-plugin/commit/b5e837768c3d3f4b0ae61ba3e37b0315df220737))
- Take an `INTERNETDATA_BASE_URL` with an `@` in its path, which was refused as a login ([`ad6b9b8`](https://github.com/internetdata/cloudfront-plugin/commit/ad6b9b8f7dcf8791f45b36eb0e97ab268c60b692))
- Take SDK 3.9.1, which recognizes four more crawlers ([`5d3ea69`](https://github.com/internetdata/cloudfront-plugin/commit/5d3ea69e29afffc57ff77854e08dec36707aa392))

## 1.0.4 - 2026-12-26

### Fixes

- Drop a visitor's own copy of the `X-InternetData` header when its name holds any mark a web server reads as a dash, such as `~` ([`be72e2f`](https://github.com/internetdata/cloudfront-plugin/commit/be72e2f3f8b9ce7c807641e98982349bc8b4f029))
- Take SDK 3.9.0, and name an `INTERNETDATA_BASE_URL` with a login in it as a wrong setting ([`be72e2f`](https://github.com/internetdata/cloudfront-plugin/commit/be72e2f3f8b9ce7c807641e98982349bc8b4f029)), ([`e13b507`](https://github.com/internetdata/cloudfront-plugin/commit/e13b507494f42ac0a35774702f7ff2c58556c70b))

## 1.0.3 - 2026-12-24

### Fixes

- Drop a visitor's own copy of the `X-InternetData` header when its name is spelled with a dot, which PHP reads as the same name ([`3c26878`](https://github.com/internetdata/cloudfront-plugin/commit/3c2687822e415e9b9224c1a3a0088ed31b49147f))
- Stop holding each new visitor for the whole time limit in an outage where the API answers with an error page, or with headers alone ([`68c1942`](https://github.com/internetdata/cloudfront-plugin/commit/68c194291cd61b38c51b49a063904a55aa4c05a5))

## 1.0.2 - 2026-12-24

### Fixes

- Go on judging an address whose answer is kept while the API is down, rather than letting it through ([`917aca2`](https://github.com/internetdata/cloudfront-plugin/commit/917aca2c5e445d310ba31fa0ec87c47470acae0f))
- Name the visitor's address in the record and the log of a lookup that failed during an outage, and have one lookup try the API after each rest ([`917aca2`](https://github.com/internetdata/cloudfront-plugin/commit/917aca2c5e445d310ba31fa0ec87c47470acae0f))
- Say in the log that a visitor was refused, not let through, when a lookup fails under `FAIL_CLOSED` ([`917aca2`](https://github.com/internetdata/cloudfront-plugin/commit/917aca2c5e445d310ba31fa0ec87c47470acae0f))
- Take a company whose name holds a domain in `BLOCK_COMPANIES`, such as `Amazon.com, Inc.`, which stopped every check ([`917aca2`](https://github.com/internetdata/cloudfront-plugin/commit/917aca2c5e445d310ba31fa0ec87c47470acae0f))

## 1.0.1 - 2026-12-24

### Fixes

- Never refuse a visitor on iCloud Private Relay, WARP or a company gateway as a proxy: `relay` alone decides about them ([`e03789f`](https://github.com/internetdata/cloudfront-plugin/commit/e03789fee021934f02f90f7da98b636f87e153f8))
- Log a failed lookup and a refused key once a minute, rather than once ([`e03789f`](https://github.com/internetdata/cloudfront-plugin/commit/e03789fee021934f02f90f7da98b636f87e153f8))

## 1.0.0 - 2026-12-23

### Features

- Look up every visitor in a Lambda@Edge function, and refuse the ones your rules match ([`42672fb`](https://github.com/internetdata/cloudfront-plugin/commit/42672fb61a6fbf1f031068b71fb2bc595adde05a))
