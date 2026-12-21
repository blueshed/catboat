# CatBoat Café on Nibrun

## The order that survives a restart

Run this before recommending a new revision to [Nibrun](https://nibrun.com/apps/catboat-cafe).
Use a disposable café and three separate browser profiles. Record the commit in the
[public preset](https://nibrun.com/apps/catboat-cafe.md), the candidate tag and the Bun version.

1. **Front of house.** Visit the bare URL signed out. It should ask for a link. Sign in with the
   owner’s private link. Add Lemon tart at 425 pence with six portions.
2. **Kitchen.** Invite Sam. Clear **Front**, which starts ticked, and tick **Kitchen**.
   Click Sam’s name and open the copied link in the second profile. Check Sam has the kitchen
   and menu, with no front-of-house order list.
3. **Customer.** Open two orders, Terrace and Window. Select Window, click Lemon tart, then
   increase the quantity to two. Open **Customer link** in the third profile at phone width.
   Check it shows Window, £8.50 and Preparing, with no staff controls or Terrace order.
   Stock should be four.
4. **Interrupt service.** Ring in Window. Sam should see two tarts. Press **Fire** in the kitchen.
   Restart the disposable server on the same disk, keeping the same address, settings and keys.
   Leave all three pages open.
5. **Finish service.** Once reconnected, Sam presses **Bump**. The customer should see Ready
   without refreshing. Reload the customer link and check the total. Press **Run** at the front.
   The customer should see Served. Press **Take money**. Terrace should still be open, Window
   paid, and stock four.

## Local results for 0.4.5

| Start                   | Resume with the same store | Result |
| ----------------------- | -------------------------- | ------ |
| Nibrun’s pinned 0906e38 | 0906e38                    | Passed |
| 0906e38                 | 0.4.5                      | Passed |
| Fresh 0.4.5             | 0.4.5                      | Passed |

The automated check used the public source archives, the preset’s checksum-verified Bun 1.5.0
Linux x64 baseline binary, port 3450, production mode, a fresh root token and public file serving
disabled. Each run used temporary storage, the original SQLite file across the restart, and three
isolated Chromium sessions. The checks include both copy-link buttons and SQLite integrity.

The local test simulates a change of source by starting the candidate against the same data. Nibrun
seeds source on creation. A new preset does not replace the code on an existing disk.

## Repeat locally

With Python 3.12, Playwright for Python and Chromium available, run the following from the folder
holding the script. Use trusted checkouts or unpacked release archives for both paths. Set
`--bun` to the executable being checked. The script starts its own local servers, uses generated
test data and removes the temporary stores afterwards. Leave Python assertions enabled.

```sh
python3 cafe_walk.py /path/to/pinned-catboat /path/to/candidate-catboat --bun /path/to/bun
```

Use `--chromium /path/to/chromium` to choose a browser. The recorded run used Playwright 1.62.0
and Chromium 156. The script runs outside the CatBoat repo and adds no app dependencies.

## Still to check on Nibrun

Use the published button to create a disposable instance. Verify the sign-in path, public HTTPS,
live updates, a real sleep and wake, and a restart with the persistent disk. Record only the
versions and outcomes. Keep sign-in links, exports and claim links private. If a check fails,
record the first failing step before recommending a new pin.
