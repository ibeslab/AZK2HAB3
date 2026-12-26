# AZK2HAB3 · Teknik Digital hands-on session

A static slide deck for the master–slave JK flip-flop in Task 1 and a choice of counter build. Task 2 is the synchronous four-bit counter. Task 3 is the alternative asynchronous ripple counter. Open `index.html` locally or serve this folder as a static site.

## Publish with GitHub Pages

1. Copy **the contents of this folder** to the root of your GitHub repository, including `.nojekyll` and `assets/`.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select **`ghpage`** and **/ (root)**, then save.
4. Open the URL shown in the Pages settings once deployment succeeds.

All local links work from a project subpath. The five demo slides link to their Dropbox preview pages. The D-latch and ripple counter demos include local MP4 files. The JK, synchronous counter, and 7-segment players stream from Dropbox.

## Circuit variants

The counter schematic (`assets/counter-wiring.svg` and `.pdf`) depicts the prototype with a 74LS283, two 74HC74s and its own 74HC14 clock. The counter does not take a clock from the JK board. The assembly deck depicts a 74HC283 and a 74HC175. Use the wiring and BOM for the implementation you are building. The Task 2 timing slide uses a slow-motion 3 → 4 animation to show the adder and register operating together.

For the JK, the web deck and final diagram use U5 pins 5 and 6 for the complementary clock. The attached JK PDF has a different inverter assignment.

The JK section starts with the two independent D latches and uses the clock from the Clock generation section.

The Uno clock slide shows the required common-ground jumper. The simulation slide links to the bundled Logisim Evolution file at `assets/sequential_circuit.circ`.

Task 3 uses two SN74LS76N ICs, a 74LS14 pushbutton clock with a 4.7 kΩ resistor and 10 µF capacitor, and four active-high LED branches on the Q outputs. The schematic is `assets/ripple-counter-wiring.pdf`. The propagation-delay slide includes a slow-motion animation of the 3 → 4 transition. The 7476 pinout is in the appendix.

## 7-segment display section

Three slides after Task 3 add a 74LS47 decoder and a common-anode display to either counter. The 74LS47 is a decimal decoder, so the display is correct only for counts 0 to 9. The schematic is `assets/seven-segment-wiring.svg` and `.pdf`, and the display chart is `assets/seven-segment-codes.svg`. The 7447 pinout is in the appendix.

## Clock generation section

Eight slides before Task 1 cover the clock for every task: why it is needed, the circuit and wiring (`assets/clean-clock.svg`), the input and output levels of the 74LS, 74HC, and 74HCT families, how the gate input current limits R, an interactive simulator, a table of where the clock connects in each task, the Arduino Uno alternative, and a verification table.

The simulator lives in `clock-sim.js` and needs no libraries. It models a pull-up R, a capacitor C and a bouncing button on node N, followed by a Schmitt-trigger inverter. Thresholds are the 74HC14 values interpolated to 5 V from the datasheet's 4.5 V and 6 V columns, the 74LS14 values at 5 V, and a VCC/2 switching point for the plain inverter. The bounce pattern is random and illustrative, so measure your own switch before relying on it. The 74HC input current is ignored. The 74LS14 input is modelled as 20 kΩ to 4.4 V (typical) or 10 kΩ to 4.4 V (worst case), fitted to its datasheet currents.
