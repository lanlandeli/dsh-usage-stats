# 📊 dsh-usage-stats

[简体中文](./README.md)

> DeepSeek Harness token usage at a glance.

[![npm version](https://img.shields.io/npm/v/dsh-usage-stats?style=flat-square&logo=npm)](https://www.npmjs.com/package/dsh-usage-stats)
[![npm downloads](https://img.shields.io/npm/dm/dsh-usage-stats?style=flat-square)](https://www.npmjs.com/package/dsh-usage-stats)
[![CI](https://img.shields.io/github/actions/workflow/status/lanlandeli/dsh-usage-stats/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/lanlandeli/dsh-usage-stats/actions)
[![Node](https://img.shields.io/badge/node-%3E%3D22.19%20%7C%7C%20%3E%3D24-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/npm/l/dsh-usage-stats?style=flat-square)](./LICENSE)

dsh-usage-stats is a lightweight usage analytics plugin for the DeepSeek Harness Web UI. It presents lifetime token totals, daily trends, activity dates, and model distribution in one dashboard.

The plugin integrates through Harness extension APIs without modifying the Web UI or official npm packages. Statistics remain on the local machine.

```sh
dsh plugin --profile web add dsh-usage-stats
```

Restart the Web profile and open **Usage Statistics** above Settings in the sidebar.

Update or remove the plugin:

```sh
dsh plugin --profile web update dsh-usage-stats
dsh plugin --profile web remove dsh-usage-stats
```

## Demo

![Usage statistics demo](./assets/usage-demo.gif)

## Screenshots

<details>
<summary>View light theme</summary>

![Light theme](./assets/dashboard-light-full.png)

</details>

<details>
<summary>View dark theme</summary>

![Dark theme](./assets/dashboard-dark-full.png)

</details>

## Features

| Module | Description |
| --- | --- |
| **Overview** | Lifetime token, session, message, active-day, streak, and top-model totals |
| **Daily trends** | Recent 7-day or 30-day token usage with per-model hover details |
| **Activity heatmap** | One year of activity levels with daily token and call details |
| **Scope filters** | Filter by workspace, main task, or subtask |
| **Call details** | Inspect per-call latency, tokens, cache rate, model, and reasoning effort with filters and pagination |
| **Data export** | Export CSV or JSON for archival or further analysis |
| **Chinese and English UI** | Follow the Harness language setting automatically |
| **Theme support** | Follow the Harness light or dark theme automatically |
| **Lightweight runtime** | No third-party charting library and no background polling |

## Fixed

### Display issues

`0.1.20` fixed clipped controls and overlapping text near the Windows title bar, along with clipped tooltips and hover ghosting in the daily trend chart.

### Harness 0.2 compatibility and usage statistics

- Updated dependency ranges and session history integration so Harness 0.2 loads the plugin at startup. [#11](https://github.com/lanlandeli/dsh-usage-stats/issues/11)
- Replayed session history to recover missing calls after a resume and repair older indexes. [#9](https://github.com/lanlandeli/dsh-usage-stats/issues/9)
- Made all provider and model combinations available in the expandable model list and included their usage in the trend chart. [#8](https://github.com/lanlandeli/dsh-usage-stats/issues/8)
- Fixed pagination in call details. [#6](https://github.com/lanlandeli/dsh-usage-stats/issues/6)

### Duplicate official module risk

`0.1.16` declares every DeepSeek Harness package used by the plugin as a peer dependency. This prevents plugin-private copies and split module identity inside a profile. The package check now rejects official modules placed in regular dependencies.

### Inherited parent context counted as subtask usage

`0.1.13` fixed an issue where forked subtasks attributed inherited parent context to their own usage. Subtasks now count only calls they produced themselves; after upgrading, statistics cached by older versions are invalidated and rebuilt using the corrected definition.

## Configuration

```yaml
config:
  indexConcurrency: 2
  cacheWriteDelayMs: 1000
  apiPath: /usage-stats/v1
```

| Option | Description | Default |
| --- | --- | --- |
| `indexConcurrency` | Number of historical sessions read concurrently (`1`–`8`) | `2` |
| `cacheWriteDelayMs` | Delay before updating the local index, in milliseconds | `1000` |
| `cachePath` | Custom index location | Harness data directory |
| `apiPath` | Statistics API path | `/usage-stats/v1` |

## Privacy and security

- The local index is stored in `DSH_HOME/usage-stats` and contains session identifiers, timestamps, working directories, model names, and token counts.
- The plugin does **not** retain prompts, responses, tool arguments, or API keys.
- See the [privacy policy](./PRIVACY.md) for the exact data scope.

## Compatibility

The tested baseline is DeepSeek Harness `0.2.2-rc.5` on the official Web UI and Windows Desktop. Installation, startup, and the stats API were also verified with the Web profile on `0.2.1-rc.2`. Running Harness `0.2.2-rc.5` through the CLI requires Node.js `24.9.0` or later.

Harness is evolving rapidly. Only environments tested by this project are declared as verified. See [Compatibility](./docs/COMPATIBILITY.md) for details.

## Issues

For a missing plugin entry, incomplete statistics, display errors, or version compatibility problems, [submit an Issue](https://github.com/lanlandeli/dsh-usage-stats/issues/new) with the Harness and Node.js versions, installation command, reproduction steps, and relevant logs or screenshots.

Do not include API keys, access tokens, or private local data in a public Issue. See the [security policy](./SECURITY.md) for vulnerability reporting.

## Acknowledgements

- Thanks to [@Grivn](https://github.com/Grivn) for identifying and analyzing inherited parent context being counted as subtask usage in [#1](https://github.com/lanlandeli/dsh-usage-stats/pull/1).
- Thanks to [@yzke](https://github.com/yzke) for proposing and implementing the Chinese and English UI adaptation in [#2](https://github.com/lanlandeli/dsh-usage-stats/pull/2).
- Thanks to [@ogj130](https://github.com/ogj130) for the initial call-detail implementation in [#3](https://github.com/lanlandeli/dsh-usage-stats/pull/3).
- Thanks to [@zhu637882-stack](https://github.com/zhu637882-stack) for reporting the duplicate official module risk in [#4](https://github.com/lanlandeli/dsh-usage-stats/issues/4).
- Thanks to [@wuyudeyu](https://github.com/wuyudeyu) for reporting the call-detail pagination issue. [#6](https://github.com/lanlandeli/dsh-usage-stats/issues/6)
- Thanks to [@z1178584203-max](https://github.com/z1178584203-max) for reporting truncated model usage and missing calls after a resume, and for providing reconciliation details. [#8](https://github.com/lanlandeli/dsh-usage-stats/issues/8) · [#9](https://github.com/lanlandeli/dsh-usage-stats/issues/9)
- Thanks to [@YANLE790510](https://github.com/YANLE790510) for reporting that Harness 0.2 skipped loading the plugin at startup. [#11](https://github.com/lanlandeli/dsh-usage-stats/issues/11)

## License

[MIT](./LICENSE)
