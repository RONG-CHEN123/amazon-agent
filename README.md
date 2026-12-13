# Amazon Agent

AI-powered Amazon Seller Operations Agent.

A Chinese-language toolkit for US marketplace sellers. Run the reporting commands locally, or use the five role profiles with a separately installed Codex CLI. No Amazon account is required for the examples.

## Quick start

Install Node.js 24 and Git. From a terminal run

```sh
git clone https://github.com/RONG-CHEN123/amazon-agent.git
cd amazon-agent
node ads-mvp/src/cli.cjs ads-mvp/examples/demo.csv
node profit-agent/cli.cjs profit-agent/input.example.json outputs/demo.html
node scripts/agent-runtime.cjs plan selection
node --test scripts/*.test.cjs ads-mvp/test/*.test.cjs
```

The synthetic CSV totals $60 spend and $300 attributed sales. Expect 20% ACOS and 5x ROAS. Open outputs/demo.html for the two synthetic products. No npm install or API key is needed for these commands.

## Architecture

- **ads-mvp** parses US advertising CSV files and calculates campaign metrics. Preserve currency and attribution headers. Set a target with `--config ads-mvp/config/demo-policy.json` only for practice.
- **profit-agent** joins offers, fees, purchase costs and shipment allocations by SKU and batch. Copy the example JSON into data/ and replace its synthetic inputs. Missing costs can leave profit unknown.
- **templates** provides evidence and review forms. Fill a copy of templates/listing/input.json and run `node scripts/validate-listing.cjs data/draft.json`. Exit 2 means further review is needed. Human review is required before publishing.
- **.codex/agents** defines selection, ads, listing, developer and tester roles. The launcher combines each profile with AGENTS.md. Review instructions before running `node scripts/agent-runtime.cjs interactive ads`. Interactive requests can use network services and incur costs.
- **desktop** contains an optional Windows Forms launcher. With Windows PowerShell and the .NET Framework compiler, run `./desktop/Build-Workbench.ps1`. Its profit shortcut expects outputs/单品利润/美国站单品利润.html generated with the profit CLI.
- **scripts** also contains supplier image intake, daily review and workbook tools. These advanced paths expect a compatible local Codex runtime with @oai/artifact-tool, sharp and JSZip. They are optional and unavailable on a plain Node installation. Use only media you have permission to process.

## Privacy and scope

No live store connection, inventory sync, seven-day account integration or automatic Amazon writes are included. Use redacted files. Keep reports in outputs/ and inputs in data/. Never commit account credentials or send confidential documents to a model. The CLI does not load .env files. Report suspected leaks privately to the maintainer.

## Dependencies and license

Core CLI tools use Node built-ins. CI uses pinned checkout and setup-node actions. External tools and packages are not bundled and retain their own licenses. MIT covers the source here. This independent project is not endorsed by Amazon or OpenAI.
