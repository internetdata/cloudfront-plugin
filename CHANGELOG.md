# Changelog

What each release changed for you, newest first. Each line is a commit's summary, linked to its full description and diff.

## 1.0.1 - 2026-12-24

### Fixes

- Never refuse a visitor on iCloud Private Relay, WARP or a company gateway as a proxy: `relay` alone decides about them ([`e03789f`](https://github.com/internetdata/cloudfront-plugin/commit/e03789fee021934f02f90f7da98b636f87e153f8))
- Log a failed lookup and a refused key once a minute, rather than once ([`e03789f`](https://github.com/internetdata/cloudfront-plugin/commit/e03789fee021934f02f90f7da98b636f87e153f8))

## 1.0.0 - 2026-12-23

### Features

- Look up every visitor in a Lambda@Edge function, and refuse the ones your rules match ([`42672fb`](https://github.com/internetdata/cloudfront-plugin/commit/42672fb61a6fbf1f031068b71fb2bc595adde05a))
