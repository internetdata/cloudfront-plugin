# [<img src="https://s3.internetdata.io/internetdata-public/brand/mark.svg" alt="InternetData" height="28"/>](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=cloudfront-plugin) InternetData for AWS CloudFront

[![release](https://img.shields.io/github/v/release/internetdata/cloudfront-plugin)](CHANGELOG.md)
[![license](https://img.shields.io/github/license/internetdata/cloudfront-plugin)](LICENSE)

The official [InternetData](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=cloudfront-plugin) app for Amazon CloudFront: a Lambda@Edge function that looks up every visitor before CloudFront answers them, and hands your origin who's behind the request. It can refuse visitors by country, network, company, or whether they come through a VPN, a proxy or Tor.

AWS WAF labels an address as a VPN, a proxy or a hosting network, for rules in your web ACL. InternetData gives your origin the whole answer for every visitor: where they are, the network and the company behind the address with its abuse contact, and for a VPN or a proxy, which service it is and when it was last seen.

## Getting Started

[![Launch Stack](https://s3.amazonaws.com/cloudformation-examples/cloudformation-launch-stack.png)](https://console.aws.amazon.com/lambda/home?region=us-east-1#/create/app?applicationId=arn:aws:serverlessrepo:us-east-1:702406389140:applications/internetdata-cloudfront)

1. Create a free API key, with no card, in the [InternetData console](https://app.internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=cloudfront-plugin).
2. Click **Launch Stack** above, which opens the app in the AWS Serverless Application Repository. Tick the box that lets the app create its IAM role, and select **Deploy**. CloudFront takes functions from US East (N. Virginia) alone, so keep that region.
3. Once it's deployed, open the stack in CloudFormation, then **Outputs**. Open the `SettingsSecret` link, select **Retrieve secret value**, then **Edit**, and paste your key beside `INTERNETDATA_API_KEY`.
4. Copy `FunctionVersion` from the same outputs. In CloudFront, open your distribution, then **Behaviors**, and edit the behavior that serves your pages. Under **Function associations**, set **Viewer request** to **Lambda@Edge** and paste the ARN.
5. In the same behavior, choose an origin request policy that forwards the visitor's headers, such as **AllViewer**, or **AllViewerExceptHostHeader** for an API Gateway or function URL origin. Without one, CloudFront keeps the visitor's record to itself.

The function runs on every request once CloudFront has deployed the change, a few minutes later.

## Read the visitor

Every request that reaches your origin carries the visitor in the `X-InternetData` header, as JSON. The function deletes any copy a visitor sends, so your origin can trust it, as long as CloudFront is the only way in.

```json
{
  "ip": "185.65.134.1",
  "matched": true,
  "signals": ["vpn"],
  "result": {
    "ip": "185.65.134.1",
    "is_vpn": true,
    "location": { "country": "NL", "city": "Amsterdam" },
    "asn": { "asn": 39351, "name": "31173 Services AB" }
  }
}
```

`result` is the API's answer with the fields your plan includes, and a field it doesn't include is absent, never `false`. `matched` says whether the visitor matched your rules, and `signals` which ones. `exempt` is `verified-bot` for a crawler let through, and `error` says why a lookup failed.

CloudFront answers from its cache without asking your origin, so a page that reads the header must not be cached, or one visitor's page is served to the next. Refusals are never cached.

## Settings

Out of the box no one is refused. Your key and every setting are one secret in AWS Secrets Manager, the one the stack's `SettingsSecret` output links. Edit it there: a change takes effect within five minutes, with nothing to deploy.

| Key | Default | What it does |
| --- | --- | --- |
| `INTERNETDATA_API_KEY` | | Your API key |
| `BLOCK` | | Signals to act on, from the table below, separated by commas |
| `BLOCK_COUNTRIES` | | Countries to act on, as two-letter codes, such as `CU, IR, KP` |
| `ALLOW_COUNTRIES` | | The only countries to let through; set this or `BLOCK_COUNTRIES` |
| `BLOCK_ASNS` | | Networks to act on by AS number, such as `AS9009, AS14061` |
| `BLOCK_COMPANIES` | | Companies to act on by domain or full name, separated by semicolons, such as `example.com; Example Hosting, Inc.` |
| `ACTION` | `block` | `block` answers a visitor who matches with a `403`; `log` lets them through marked |
| `ALLOW_IPS` | | Addresses and ranges never looked up, such as `203.0.113.7, 2001:db8::/32` |
| `ALLOW_PATHS` | | Skip lookups for paths starting with one of these prefixes, such as `/webhooks/, /api/health`. A path that can lead outside the prefix, or a request with `X-Original-URL`, `X-Rewrite-URL`, `X-Script-Name`, `SCRIPT_NAME` or `PATH_INFO`, still gets checked unless the address is in `ALLOW_IPS` |
| `BLOCK_MESSAGE` | | The sentence a refused visitor reads, in place of one naming what was found |
| `FAIL_CLOSED` | `false` | `true` refuses visitors while the API can't be reached, and asks them to try again in a minute |
| `FORWARD` | `true` | Whether the answer reaches your origin |
| `TIMEOUT_MS` | `2500` | How long a lookup may hold a request before the visitor is let through |
| `CACHE_TTL` | `3600` | How long an answer is kept, in seconds |

## Signals

| Signal | Matches | Answered on |
| --- | --- | --- |
| `tor` | Any Tor node | a free key |
| `relay` | iCloud Private Relay and company web gateways, mostly ordinary people | a free key |
| `vpn` | Commercial and self-hosted VPN servers | a paid plan |
| `pubproxy` | Open proxies anyone can connect through | a paid plan that includes it |
| `resproxy` | Home connections rented out as proxies | a paid plan that includes it |
| `mobproxy` | Phone connections rented out as proxies | a paid plan that includes it |
| `dcproxy` | Proxies running in datacenters | a paid plan that includes it |
| `ispproxy` | Datacenter proxies on an internet provider's address space | a paid plan that includes it |
| `hosting` | Servers at hosting and cloud providers | a paid plan |
| `smtp` | Addresses that run a mail server | a paid plan that includes it |

Country and network rules work on a free key, and company rules on a paid plan that includes the company, at the volume you need. The [pricing page](https://internetdata.io/pricing?utm_source=readme&utm_medium=referral&utm_campaign=cloudfront-plugin) says which plan answers what. A rule on something your plan doesn't answer never matches, and the function logs that.

A crawler whose operator vouches for its address, such as Googlebot, is never refused, where your plan answers `bot`. Without that, let the ranges your search engines publish through with `ALLOW_IPS` before you act on `hosting` or let in only some countries. The log reminds you once. A privacy relay is judged as a relay alone, even where it runs on a hosting network or its address is also seen in a proxy pool.

## Costs and failures

Each copy of the function keeps an address's answer for an hour. CloudFront runs many copies at once, and each looks an address up for itself, so give your static files a behavior of their own without the function, for a path such as `/assets/*`. AWS charges for the function's requests and running time and for the secret.

If the API doesn't answer within `TIMEOUT_MS`, or your quota is used up, the visitor goes through and the header says why, unless `FAIL_CLOSED` is `true`. After a refused key or a used-up quota, the API is asked again every half minute. CloudFront gives the function 5 seconds in all, so a lookup never runs past 4 seconds, whatever `TIMEOUT_MS` says. A setting that's wrong stops the function checking anyone until it's fixed, and its log names it. A name in the secret that isn't a setting is logged too, and does nothing. Lambda@Edge logs to CloudWatch in the region nearest the visitor, under `/aws/lambda/us-east-1.<the stack's name>`.

## Updating

Launch the newest version from the Serverless Application Repository with the same application name, then paste the new `FunctionVersion` into the behavior. Your key and settings stay as they are.

To remove it, take the function out of every behavior first. AWS deletes its copies at the edge within a few hours, and only then lets you delete the stack.

## What it sends

The visitor's IP address, with your API key, to `https://api.internetdata.io`. Nothing else about the visitor leaves your AWS account.

## Development

`npm install`, then `npm test`, which builds the function and runs it against stand-ins for Secrets Manager and the API. `npm run e2e` runs it in AWS's own Lambda image. To deploy your own copy, `npm run build`, then `sam deploy --guided --region us-east-1` with the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).

## Other Libraries

There are official InternetData client libraries available for many languages including PHP, Python, Go, Java, and Ruby. See our GitHub at https://github.com/internetdata for more.

## About InternetData

Geolocation, anonymity, ownership, network, service and domain data for any IP address, AS or domain, by API or as databases you download.

[<picture><source media="(prefers-color-scheme: dark)" srcset="https://s3.internetdata.io/internetdata-public/brand/logo-dark.svg"><img src="https://s3.internetdata.io/internetdata-public/brand/logo.svg" alt="InternetData" height="40"/></picture>](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=cloudfront-plugin)

## License

This project is licensed under the [MIT License](LICENSE).
