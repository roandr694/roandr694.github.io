## From a score to a performance

A score tells a pianist which notes to play and roughly when. It leaves almost everything that makes a performance sound human to the player: how much to slow down at the end of a phrase, which voice in a chord to bring out, how long to hold each note, and how far to press the sustain pedal. If a computer plays a score exactly as written, every quarter note lasts the same time and every note is struck equally hard. The result is accurate, but it sounds mechanical.

Listening Pianist takes a score as MusicXML or MIDI and produces an expressive performance of it, first as a performance MIDI file and then as audio. I designed and trained the model, built the evaluation and wrote the sound engine. The project ran as a series of logged experiments, 27 in total, each with its command, git hash, seed and result, so every number on this page comes from a recorded run.

<figure class="project-figure">
  <ol class="dj-pipeline" aria-label="Listening Pianist pipeline">
    <li><svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h26M3 13h26M3 18h26M3 23h26"/><circle cx="10" cy="20.5" r="2.5" fill="currentColor"/><path d="M12.5 20.5V6"/><circle cx="21" cy="15.5" r="2.5" fill="currentColor"/><path d="M23.5 15.5V3"/></svg><strong>Score</strong><span>MusicXML or MIDI</span></li>
    <li><svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6h6v4H5zM13 12h9v4h-9zM8 18h5v4H8zM17 24h10v4H17z"/></svg><strong>Note features</strong><span>28 per note</span></li>
    <li><svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 24C10 24 10 8 16 8s6 16 12 16"/><circle cx="4" cy="24" r="2" fill="currentColor"/><circle cx="28" cy="24" r="2" fill="currentColor"/></svg><strong>Flow transformer</strong><span>Timing, loudness, pedal</span></li>
    <li><svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="26" height="18" rx="2"/><path d="M9 7v11m5-11v11m5-11v11m5-11v11"/></svg><strong>Sample piano</strong><span>Half pedal</span></li>
    <li><svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13v6h5l7 6V7l-7 6zM21 11a7 7 0 0 1 0 10M25 7a12 12 0 0 1 0 18"/></svg><strong>Audio</strong><span>Hall or studio</span></li>
  </ol>
  <figcaption>The model decides how to play each note. A separate sample engine turns those decisions into sound.</figcaption>
</figure>

## What the model has to decide

For every note in the score, the model predicts a handful of numbers. Each one is measured relative to what the score says, so the model learns interpretation instead of memorizing absolute values.

| Quantity | What it means at the piano | How it is stored |
| --- | --- | --- |
| Tempo | Speeding up and slowing down across a phrase (rubato) | log ratio of the played tempo to the written tempo |
| Timing | Small offsets, such as a melody note landing slightly before its chord | deviation from the local beat |
| Velocity | How hard the key is struck, which sets loudness and tone | MIDI velocity, 1 to 127 |
| Articulation | Legato versus detached playing | log ratio of the played length to the written length |
| Pedal | How deeply the sustain pedal is pressed | depth at four points between this note and the next |

The pedal needs four values per note because pianists often lift and re-press the pedal while a note is still sounding, to clear the old harmony without breaking the melody. A single value at each onset would miss that gesture.

## The model: a rectified-flow transformer

Many performances of the same score are equally good. Two great pianists can take very different tempos through the same passage. A model trained to predict the single most likely value would average those choices and produce a flat compromise. I wanted a model that samples one plausible interpretation at a time, so I used a generative method called rectified flow.

Rectified flow starts from random noise and moves it, step by step, toward something that looks like real data. During training, the model sees a real performance mixed with noise in some proportion, called the flow time $t$, and learns which direction leads from that mixture toward the real performance. To generate, it starts at $t = 0$ with pure noise and follows its own predicted directions to $t = 1$. Each starting point ends at a different performance, which gives genuine variety between samples.

<figure class="project-figure">
  <a href="/images/listening-pianist/rectified-flow-toy.webp"><img src="/images/listening-pianist/rectified-flow-toy.webp" width="1920" height="800" loading="lazy" alt="Toy illustration: grey points of random noise on the left move along nearly straight lines to two clusters of teal points on the right."></a>
  <figcaption>A two-dimensional toy example of rectified flow, drawn for this page and separate from the trained model. Noise points on the left travel toward two clusters, which stand in for two styles of playing a phrase. In the real model each point has thousands of dimensions, one group of numbers per note.</figcaption>
</figure>

If $x_0$ is noise and $x_1$ is a real performance, a training example at time $t$ is the straight-line mix

$$
x_t = (1 - t)\,x_0 + t\,x_1 ,
$$

and the network $v_\theta$ is trained so that $v_\theta(x_t, t, \text{score}) \approx x_1 - x_0$, the direction of that line. Generation then takes 32 small Euler steps, $x \leftarrow x + \tfrac{1}{32}\,v_\theta(x, t, \text{score})$, from $t = 0$ to $t = 1$.

The network itself is a transformer with 12 blocks, 768 channels wide, and 85 million parameters. It reads the score in windows of 512 notes that overlap by half, so a long piece is performed in consistent sections.

<figure class="project-figure">
  <a href="/images/listening-pianist/architecture.svg"><img src="/images/listening-pianist/architecture.svg" width="960" height="520" loading="lazy" alt="Architecture diagram. The score becomes 28 features per note. Together with optional conditioning (pianist, six style controls, revealed values) and a noisy performance, it enters the 12-block FlowPerformer transformer. After 32 Euler steps it outputs tempo, timing, velocity, articulation and four pedal values per note, which become performance MIDI, then audio through the sample engine and a room."></a>
  <figcaption>The full system. Conditioning inputs are optional. With none of them, the model plays the score in a generic style.</figcaption>
</figure>

### Steering an interpretation

Three kinds of optional input let a user shape the result.

- A **pianist embedding** conditions the model on the style of one of 155 pianists who have at least 20 performances in the training data, or on a weighted mix of several. These embeddings come from recordings by those pianists, so the output is a performance in a learned style, never a recording of that person.
- **Six style controls** (tempo, rubato, loudness, dynamic range, articulation and pedal) act like knobs. Each is a standardized score computed over a whole training performance, so asking for more rubato changes the character of the entire piece.
- **Revealed values** fix part of the answer. For example, a user can draw a tempo curve and let the model fill in loudness, articulation and pedal to match. I call this conductor mode.

During training each of these inputs is dropped at random, which is what lets the model also play with none of them.

## Training on 1.8 billion notes

Good training data for this task is scarce. The ideal example is a performance recorded on a piano with key and pedal sensors, aligned note by note with its score. Only a few hundred such performances are public. Audio transcriptions of performances are far more plentiful but noisier, and many performances come with no score at all. I used all three kinds, in three stages that move from plentiful data to precise data.

<figure class="project-figure">
  <a href="/images/listening-pianist/training.svg"><img src="/images/listening-pianist/training.svg" width="960" height="300" loading="lazy" alt="Three training stages. Stage 0 pretrains on 1.80 billion performed notes without scores. Stage 1 trains score-to-performance on about 96 thousand aligned pairs. Stage 2 fine-tunes on 710 ASAP performances with captured pedal."></a>
  <figcaption>Each stage starts from the weights of the one before.</figcaption>
</figure>

In pretraining, the model learns what piano playing looks like by filling in masked spans of performances that have no score. The corpus combines Aria-MIDI, the transcriptions in PianoCoRe and MAESTRO: 876,255 performances and 1,801,351,763 notes after filtering. Every performance of a piece held out for evaluation was removed first. A filter I tested separately caught all 79 held-out ASAP performances without removing any unrelated piece.

The final stage uses only [ASAP](https://github.com/fosfrancesco/asap-dataset), whose performances were captured on instruments with a pedal sensor. Audio transcriptions record the pedal as either up or down, and earlier experiments showed that training on them made the model's pedal worse. Restricting the pedal to captured data let the model learn half pedaling, which pianists use constantly.

## Making it sound like a piano

A performance MIDI file still needs an instrument. Common software synthesizers read the sustain pedal as a switch, on or off. That discards the half pedal the model had learned. I wrote a sample-based piano engine in Python on the Salamander Grand Piano library, a Yamaha C5 recorded at 16 velocity layers by Alexander Holm (CC BY 3.0).

The engine picks the nearest recorded key and velocity layer for each note and retunes it with the instrument's tuning table. It decides how quickly each string is damped from the pedal depth, checked every 5 ms. With the pedal above 80% of its travel the strings ring freely. Below 20% they are fully damped, and in between they decay at an intermediate rate. Bass strings take longer to stop than treble strings, the highest keys have no dampers as on a real grand, and the library's key-release and pedal noises are mixed in. A synthetic concert hall or studio room is added for listening only. Evaluation always compares dry audio.

## Listening

These three clips play the same opening passage of Chopin's Ballade No. 4 in F minor, Op. 52, through the same piano engine and hall. The piece was in the held-out test set, so none of the models had been trained on it.

<figure class="project-figure">
  <h3 id="lp-deadpan">The score as written</h3>
  <audio controls preload="none" aria-labelledby="lp-deadpan" style="width:100%;max-width:34rem" src="/files/listening-pianist/ballade4-deadpan.mp3"><a href="/files/listening-pianist/ballade4-deadpan.mp3">Play the deadpan MP3</a></audio>
  <figcaption>Constant tempo, constant velocity and no pedal. This is the baseline every model has to improve on.</figcaption>
</figure>

<figure class="project-figure">
  <h3 id="lp-v3">Listening Pianist</h3>
  <audio controls preload="none" aria-labelledby="lp-v3" style="width:100%;max-width:34rem" src="/files/listening-pianist/ballade4-v3.mp3"><a href="/files/listening-pianist/ballade4-v3.mp3">Play the Listening Pianist MP3</a></audio>
  <figcaption>One sample from the final model with no pianist or style conditioning.</figcaption>
</figure>

<figure class="project-figure">
  <h3 id="lp-pt">Pianist Transformer</h3>
  <audio controls preload="none" aria-labelledby="lp-pt" style="width:100%;max-width:34rem" src="/files/listening-pianist/ballade4-pianist-transformer.mp3"><a href="/files/listening-pianist/ballade4-pianist-transformer.mp3">Play the Pianist Transformer MP3</a></audio>
  <figcaption>The released Pianist Transformer model on the same passage, rendered the same way.</figcaption>
</figure>

Over the whole ballade, the tempo curves show how each system shapes time. The human line is one of the 12 recorded performances of this piece in the test set.

<figure class="project-figure">
  <a href="/images/listening-pianist/tempo-curves.webp"><img src="/images/listening-pianist/tempo-curves.webp" width="1920" height="840" loading="lazy" alt="Tempo over the bars of Chopin's Ballade No. 4 for the deadpan score, Pianist Transformer, a human pianist and Listening Pianist. Both models follow the human's slowing at bar 7 and the surge near bar 77; the human pushes harder between bars 40 and 70."></a>
  <figcaption>Tempo across Chopin's Ballade No. 4, smoothed over five beats. Both models follow the large shape of the human reading, including the surge near bar 77. The human takes the middle section, bars 40 to 70, considerably faster than either model.</figcaption>
</figure>

## How I measured it

Comparing performances is hard because there is no single correct answer. I used several complementary measures, each computed on pieces the models never saw, against every available human performance of the same piece.

- **Correlations** compare a model's per-note curves (velocity, tempo and articulation) with each human's. A high tempo correlation means the model slows down and speeds up in the same places as people do, even if the amounts differ.
- **Energy score** compares the set of four sampled performances with the set of human performances. It rewards being close to the humans and also rewards variety between samples, as long as that variety resembles the variety among the humans. Lower is better. It is the main number I used to compare systems.
- **Nearest-human distance** measures how close each sample comes to its closest human performance. It slightly favors flat playing, so I only read it alongside the others.
- **Distribution distances** (Jensen-Shannon divergence) check that the overall statistics of velocity, note length, time between onsets and pedal depth match human playing. I report these both with my own binning and with the metric used by the Pianist Transformer authors.

With only a handful of pieces, differences between systems can easily come from which pieces happened to be in the test set. To check, I used a paired bootstrap over pieces. The comparison is recomputed 10,000 times on random resamples of the pieces, and a difference counts as resolved only when its 95% interval excludes zero.

## The pedal that looked wrong

Midway through, the pedal distance for the final model jumped from 0.05 to 0.24, which looked like a serious regression. Before changing the model, I checked what the pianists' pedal data looked like. At 45% of note onsets, the human pianists in ASAP have the pedal somewhere between up and down. The model's distribution of pedal depths matched theirs closely.

<figure class="project-figure">
  <a href="/images/listening-pianist/pedal-eighths.webp"><img src="/images/listening-pianist/pedal-eighths.webp" width="1600" height="720" loading="lazy" alt="Bar chart of pedal depth at note onsets in eight bins from up to down. Human pianists and the model have nearly the same shares in every bin: about 27% and 25% fully up, about 31% and 27% fully down, and the rest spread across partial depths."></a>
  <figcaption>Pedal depth at each note onset on the validation pieces, in eighths of the pedal's travel. Human values come from the pedal sensor.</figcaption>
</figure>

The metric was the problem. It had compared pedal values in 128 bins, one per MIDI controller step, so a pedal at 83 against a human's 84 counted as a complete miss. The model averages the pedal across the notes of a chord, so it rarely landed on exactly the integers the sensor wrote. Measured in eighths of the travel, the divergence is 0.007. A second issue was that the larger validation set used transcribed pedals with only two values, which no continuous pedal can match bin for bin. I changed the metric and left the model unchanged.

## Results on the held-out test

The test set is 15 works from ASAP (Bach, Beethoven, Chopin, Liszt and Schubert) with 74 human performances. I opened it once, after freezing the model, the code and the evaluation, and compared five other systems:

- **Pianist Transformer**, a recent large transformer for expressive performance, using its released weights.
- **PianoFlow** from SyMuPe, also a flow-based model, using its released weights.
- **DExter**, a diffusion model, retrained on my data split.
- A hand-written **rule-based** performer.
- **Deadpan**, the score played exactly as written.

| System | Velocity corr. ↑ | Tempo corr. ↑ | Articulation corr. ↑ | Energy ↓ |
| --- | --- | --- | --- | --- |
| Listening Pianist | 0.574 | **0.620** | 0.414 | **1.260** |
| Pianist Transformer | 0.503 | 0.421 | **0.501** | 1.418 |
| PianoFlow | **0.580** | 0.406 | 0.469 | 1.348 |
| DExter (retrained) | 0.204 | 0.178 | 0.137 | 2.216 |
| Rules | 0.450 | 0.532 | 0.096 | 2.144 |
| Deadpan | n/a | 0.107 | 0.034 | 2.407 |

<figure class="project-figure">
  <a href="/images/listening-pianist/test-results.webp"><img src="/images/listening-pianist/test-results.webp" width="2100" height="720" loading="lazy" alt="Difference between Listening Pianist and each published model on five metrics with 95% intervals. Against Pianist Transformer, Listening Pianist is better on velocity, tempo and energy and worse on articulation. Against PianoFlow, it is better on tempo, and the other differences include zero."></a>
  <figcaption>Paired bootstrap over the 15 test works. Points right of zero favor Listening Pianist; a filled point means the 95% interval excludes zero.</figcaption>
</figure>

Tempo is the clearest result. Listening Pianist's tempo correlation is 0.20 higher than both Pianist Transformer and PianoFlow, and both differences are resolved. It also has the best energy score, resolved against Pianist Transformer, and the closest overall distributions (mean divergence 0.021, compared with 0.063 and 0.087). Its loudness follows the written dynamics as closely as the human pianists' does: a rank correlation of 0.33 for both. Velocity is level with PianoFlow and better than Pianist Transformer.

Articulation is where it falls short. Pianist Transformer holds notes for lengths closer to the human players' (+0.087, resolved), and PianoFlow is close to a resolved lead as well. On a larger validation set Listening Pianist had led Pianist Transformer on articulation, so that advantage did not carry over to the test works.

Two caveats matter for reading these numbers. The test covers one training seed, four samples per work and 15 works. In addition, Pianist Transformer and PianoFlow were trained on large corpora that may include these same pieces (PianoFlow's training data includes a version of ASAP), which would favor them. Listening Pianist never saw any performance of the test works.

## Ideas that did not survive

The original plan included more structure than the final model has. I tested each idea and kept only what helped.

- **A bar-level planner** that first sketched a tempo and loudness plan and then filled in notes. Plans taken from real performances helped, but the planner's own generated plans did not beat letting the model decide directly.
- **Body-aware features**, such as hand stretch and leap distance, to capture effects like a slight delay before a large jump. They gave a small gain in a small model. I left them out of the final model, which can see leaps and stretches directly in the pitches and timing it reads.
- **Reward fine-tuning** toward following the score's markings, such as hairpins, accents, staccatos and fermatas, checked automatically. The model obeyed the markings more often but sounded less natural, so I left it out.

## Credits and responsible use

The Salamander Grand Piano samples are by Alexander Holm under CC BY 3.0. The model's training data includes corpora licensed for non-commercial use, so the weights are for non-commercial research. Several of the pianists available for conditioning are living artists. The model learns statistics from their recordings and does not reproduce their playing, and its output should never be presented as their performance.
