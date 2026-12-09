# Repository instructions

For requested implementation changes to app code, assets, or behavior, ensure the current batch of changes has exactly one version bump:

- Increment the patch component of `version` in `manifest.json` (for example, `1.5.0` to `1.5.1`).
- Increment the numeric suffix in `CACHE_NAME` in `sw.js` by one (for example, `spendlog-cache-v16` to `spendlog-cache-v17`).

Before changing either identifier:

- Check whether the current branch has commits pending push by comparing `HEAD` with its configured upstream (for example, with `git rev-list --count @{upstream}..HEAD`). If there are commits ahead, do not increment either identifier and tell the user why. If the branch has no configured upstream or the ahead/behind status cannot be determined, do not increment them; explain that the push status could not be verified.
- Check whether either identifier already differs from its value in `HEAD`. If so, treat the bump as already applied to the current uncommitted batch and do not increment either identifier again. If only one identifier has changed, do not change either; report that the pair is inconsistent.

When there are no commits ahead and neither identifier has already changed in the working tree, increment both together. Their numeric portions are independent. Uncommitted changes alone do not count as commits pending push.
