# Aura — AI Answers

Aura is a responsive, browser-based question-answering assistant. It includes streaming responses, prompt starters, answer styles, and searchable history saved on the current browser.

## Run locally

From the repository directory, run:

```powershell
python -m http.server 8000 --directory dist
```

Open `http://localhost:8000`, choose **Connect AI**, and sign in to Puter. Aura sends prompts and relevant conversation context to Puter and uses Gemini 3.5 Flash-Lite. Puter accounts include a free AI allowance. No API key is needed. See the [provider’s model and usage documentation](https://developer.puter.com/ai/google/gemini-3.5-flash-lite/).

## Mascot

The built-in ImageGen tool created `dist/aura-mascot.webp` from this prompt:

> Use case: stylized-concept. Create a premium 3D app hero mascot on a genuinely transparent background for a Gen Z question-answering app. A single plump four-point sparkle star with wavy sculpted points, like an inflated vinyl designer toy. Glossy ultraviolet and lavender purple with pearly lilac specular highlights, soft dark violet shadows and subtle hot-pink rim lighting. The star is tilted a little clockwise, seen at a slight 3/4 angle, with two tiny vertical dark plum oval eyes and a confident subtle curved smile pressed into the front. Plush rounded silhouette, no arms or legs, visibly three-dimensional, sleek playful art direction, realistic softbox reflections. Fill the square frame with the entire single star, including all four points, using modest even padding. No text, no watermark, no floor or cast shadow, no background, no border, no other objects.
