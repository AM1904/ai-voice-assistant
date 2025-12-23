import express from 'express';
import cors from 'cors';
import axios from 'axios';
import dotenv from 'dotenv';
import { getJson } from 'serpapi';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// Configuration
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const HUGGINGFACE_API_KEY = process.env.HUGGINGFACE_API_KEY;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const SERPAPI_KEY = process.env.SERPAPI_KEY;
const AI_PROVIDER = process.env.AI_PROVIDER || 'groq'; // 'openai', 'huggingface', or 'groq'

// Conversation history for context (optional - store per session)
const conversationHistory = {};

// Initialize conversation history
function getConversationHistory(sessionId) {
  if (!conversationHistory[sessionId]) {
    conversationHistory[sessionId] = [
      {
        role: 'system',
        content: 'You are a helpful AI assistant with access to current web information. When provided with web search results, use them to give accurate, up-to-date answers. Always cite where information comes from when using search results. Be concise and clear in your responses.'
      }
    ];
  }
  return conversationHistory[sessionId];
}

// OpenAI API call
async function callOpenAI(message, sessionId) {
  const history = getConversationHistory(sessionId);
  
  // Add user message to history
  history.push({
    role: 'user',
    content: message
  });

  try {
    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: 'gpt-3.5-turbo',
        messages: history,
        max_tokens: 150,
        temperature: 0.7
      },
      {
        headers: {
          'Authorization': `Bearer ${OPENAI_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    const assistantMessage = response.data.choices[0].message.content;
    
    // Add assistant response to history
    history.push({
      role: 'assistant',
      content: assistantMessage
    });

    // Keep last 10 messages for context
    if (history.length > 20) {
      conversationHistory[sessionId] = history.slice(-20);
    }

    return assistantMessage;
  } catch (error) {
    console.error('OpenAI API Error:', error.response?.data || error.message);
    throw new Error(`OpenAI API Error: ${error.response?.data?.error?.message || error.message}`);
  }
}

// Search the web for current information
async function searchWeb(query) {
  try {
    const response = await getJson({
      engine: "google",
      api_key: SERPAPI_KEY,
      q: query,
      num: 3
    });

    const results = response.organic_results || [];
    let searchContext = "";
    
    results.slice(0, 3).forEach((result, index) => {
      searchContext += `[${index + 1}] ${result.title}\n${result.snippet}\n\n`;
    });

    return searchContext || "No recent information found.";
  } catch (error) {
    console.error('Search error:', error.message);
    return null;
  }
}

// Determine if query needs web search
function needsWebSearch(message) {
  const searchKeywords = [
    'latest', 'recent', 'current', 'today', 'now', 'news',
    'weather', 'stock', 'price', 'score', 'update',
    'who is', 'what is happening', 'current events',
    '2024', '2025'
  ];
  
  const lowerMessage = message.toLowerCase();
  return searchKeywords.some(keyword => lowerMessage.includes(keyword));
}

// Groq API call (FREE and FAST!)
async function callGroq(message, sessionId) {
  const history = getConversationHistory(sessionId);
  
  // Check if we need to search the web
  let searchResults = null;
  if (SERPAPI_KEY && needsWebSearch(message)) {
    console.log('Searching web for current information...');
    searchResults = await searchWeb(message);
  }
  
  // Build user message with search context
  let userMessage = message;
  if (searchResults) {
    userMessage = `Based on this current web information:\n\n${searchResults}\n\nUser question: ${message}\n\nProvide an accurate answer using the above information.`;
  }
  
  // Add user message to history
  history.push({
    role: 'user',
    content: userMessage
  });

  try {
    console.log('Calling Groq API...');
    const response = await axios.post(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        model: 'llama-3.3-70b-versatile',
        messages: history,
        max_tokens: 200,
        temperature: 0.5
      },
      {
        headers: {
          'Authorization': `Bearer ${GROQ_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    console.log('Groq response received');
    const assistantMessage = response.data.choices[0].message.content;
    
    // Add assistant response to history
    history.push({
      role: 'assistant',
      content: assistantMessage
    });

    // Keep last 20 messages for context
    if (history.length > 20) {
      conversationHistory[sessionId] = history.slice(-20);
    }

    return assistantMessage;
  } catch (error) {
    console.error('Groq API Error:', error.response?.data || error.message);
    throw new Error(`Groq API Error: ${error.response?.data?.error?.message || error.message}`);
  }
}

// Hugging Face API call
async function callHuggingFace(message, sessionId) {
  const history = getConversationHistory(sessionId);
  
  // TEMPORARY: Mock responses for testing without API costs
  const mockResponses = {
    'hello': 'Hello! How can I help you today?',
    'hi': 'Hi there! What can I do for you?',
    'how are you': 'I\'m doing great, thank you for asking! How are you?',
    'what is your name': 'I\'m your AI voice assistant!',
    'thank you': 'You\'re welcome!',
    'bye': 'Goodbye! Have a great day!',
  };
  
  // Check for mock responses
  const lowerMessage = message.toLowerCase().trim();
  for (const [key, value] of Object.entries(mockResponses)) {
    if (lowerMessage.includes(key)) {
      history.push({ role: 'user', content: message });
      history.push({ role: 'assistant', content: value });
      return value;
    }
  }
  
  // Generic response for other queries
  const genericResponse = `I heard you say: "${message}". I'm a simple AI assistant currently in test mode. Try saying "hello", "how are you", or "what is your name"!`;
  
  history.push({ role: 'user', content: message });
  history.push({ role: 'assistant', content: genericResponse });
  
  return genericResponse;
}

// Main chat endpoint
app.post('/api/chat', async (req, res) => {
  try {
    const { message, voicePreference } = req.body;
    const sessionId = req.headers['x-session-id'] || 'default';

    // Validate input
    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return res.status(400).json({
        error: 'Invalid message. Please provide a non-empty message.'
      });
    }

    // Validate API keys
    if (AI_PROVIDER === 'openai' && !OPENAI_API_KEY) {
      return res.status(500).json({
        error: 'OpenAI API key not configured'
      });
    }

    if (AI_PROVIDER === 'huggingface' && !HUGGINGFACE_API_KEY) {
      return res.status(500).json({
        error: 'Hugging Face API key not configured'
      });
    }

    if (AI_PROVIDER === 'groq' && !GROQ_API_KEY) {
      return res.status(500).json({
        error: 'Groq API key not configured'
      });
    }

    // Call appropriate AI service
    let response;
    if (AI_PROVIDER === 'openai') {
      response = await callOpenAI(message, sessionId);
    } else if (AI_PROVIDER === 'groq') {
      response = await callGroq(message, sessionId);
    } else {
      response = await callHuggingFace(message, sessionId);
    }

    res.json({
      response: response,
      voicePreference: voicePreference || 'female',
      provider: AI_PROVIDER
    });

  } catch (error) {
    console.error('Chat endpoint error:', error);
    res.status(500).json({
      error: error.message || 'Internal server error'
    });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    provider: AI_PROVIDER,
    openaiConfigured: !!OPENAI_API_KEY,
    huggingfaceConfigured: !!HUGGINGFACE_API_KEY,
    groqConfigured: !!GROQ_API_KEY
  });
});

// Clear session history
app.post('/api/clear-history', (req, res) => {
  const sessionId = req.headers['x-session-id'] || 'default';
  delete conversationHistory[sessionId];
  res.json({ message: 'Conversation history cleared' });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

app.listen(PORT, () => {
  console.log(`🚀 AI Voice Assistant backend running on port ${PORT}`);
  console.log(`📌 AI Provider: ${AI_PROVIDER}`);
  console.log(`✅ Health check: GET /api/health`);
});