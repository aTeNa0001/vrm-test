require("dotenv").config();

const express = require("express");
const cors = require("cors");
const OpenAI = require("openai");
const fs = require("fs");
const path = require("path");

const app = express();

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

app.use(cors());
app.use(express.json());

app.use(express.static(path.join(__dirname, "public")));
app.use("/audio", express.static(path.join(__dirname, "public", "audio")));

const VOICEVOX_URL = "http://localhost:50021";
const VOICEVOX_SPEAKER = 58;

const messages = [
  {
    role: "system",
    content:
      "あなたはUnity上の3Dアバターとして会話するAIです。返答は日本語で、短く自然にしてください。1〜2文で返してください。絵文字、特殊記号、機種依存文字は使わないでください。返答は必ずJSONのみで返してください。形式は {\"text\":\"返答文\",\"emotion\":\"neutral|happy|sad|angry|surprised\"} です。",
  },
];

function safeParseAiJson(outputText) {
  try {
    const cleaned = outputText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();

    const parsed = JSON.parse(cleaned);

    return {
      text:
        typeof parsed.text === "string"
          ? parsed.text
          : "すみません、うまく返答できませんでした。",
      emotion:
        typeof parsed.emotion === "string" ? parsed.emotion : "neutral",
    };
  } catch (error) {
    return {
      text: outputText,
      emotion: "neutral",
    };
  }
}

async function createVoicevoxAudio(text) {
  const queryResponse = await fetch(
    `${VOICEVOX_URL}/audio_query?text=${encodeURIComponent(
      text
    )}&speaker=${VOICEVOX_SPEAKER}`,
    {
      method: "POST",
    }
  );

  if (!queryResponse.ok) {
    throw new Error(`VOICEVOX audio_query failed: ${queryResponse.status}`);
  }

  const audioQuery = await queryResponse.json();

  const synthesisResponse = await fetch(
    `${VOICEVOX_URL}/synthesis?speaker=${VOICEVOX_SPEAKER}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(audioQuery),
    }
  );

  if (!synthesisResponse.ok) {
    throw new Error(`VOICEVOX synthesis failed: ${synthesisResponse.status}`);
  }

  const buffer = Buffer.from(await synthesisResponse.arrayBuffer());

  const audioFileName = `reply-${Date.now()}.wav`;
  const audioPath = path.join(__dirname, "public", "audio", audioFileName);

  fs.writeFileSync(audioPath, buffer);

  return audioFileName;
}

app.post("/chat", async (req, res) => {
  try {
    const userText = req.body.message;

    if (!userText || typeof userText !== "string") {
      return res.status(400).json({
        reply: "メッセージが空です。",
        emotion: "neutral",
        audioUrl: null,
      });
    }

    console.log("Unityから受信:", userText);

    messages.push({
      role: "user",
      content: userText,
    });

    if (messages.length > 21) {
      messages.splice(1, messages.length - 21);
    }

    const response = await client.responses.create({
      model: "gpt-5-nano",
      input: messages,
    });

    const aiOutputText = response.output_text.normalize("NFC");
    const aiResult = safeParseAiJson(aiOutputText);

    const reply = aiResult.text.normalize("NFC");

    const emotion = ["neutral", "happy", "sad", "angry", "surprised"].includes(
      aiResult.emotion
    )
      ? aiResult.emotion
      : "neutral";

    console.log("AI返答:", reply);
    console.log("感情:", emotion);

    messages.push({
      role: "assistant",
      content: JSON.stringify({
        text: reply,
        emotion,
      }),
    });

    const audioFileName = await createVoicevoxAudio(reply);

    res.json({
      reply,
      emotion,
      audioUrl: `http://localhost:3000/audio/${audioFileName}`,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      reply: "すみません、AIまたは音声合成でエラーが起きました。",
      emotion: "sad",
      audioUrl: null,
    });
  }
});

app.listen(3000, () => {
  console.log("Server running at http://localhost:3000");
});