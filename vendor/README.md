# Third-party code

`efb-api` is the unchanged EFB API 1.0.3 by Asobo Studio (MIT license, see its `package.json`), copied from the MSFS 2024 SDK:
`Samples\DevmodeProjects\EFB\PackageSources\efb_api`. The version on npm (`@microsoft/msfs-efb-api` 1.0.2) lacks functions this
app uses. With the copy, the app can be built without the SDK, for example by the release workflow on GitHub.
