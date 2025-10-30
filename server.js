// server.js
require('dotenv').config();
const express = require('express');
const multer = require('multer');
const fetch = require('node-fetch'); // if Node >=18 you can use global fetch and remove this package
const FormData = require('form-data');
const path = require('path');

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024 } }); // 6MB

const WP_SITE = (process.env.WP_SITE || '').replace(/\/$/, '');
const WP_USER = process.env.WP_USER || '';
const WP_APP_PASSWORD = process.env.WP_APP_PASSWORD || '';

// Basic check
if (!WP_SITE || !WP_USER || !WP_APP_PASSWORD) {
  console.error('ERROR: missing WP_SITE, WP_USER or WP_APP_PASSWORD env variables.');
  // Do not exit — allow Render to start so logs show the problem.
}

function wpAuthHeader() {
  return 'Basic ' + Buffer.from(`${WP_USER}:${WP_APP_PASSWORD}`).toString('base64');
}

async function uploadMediaToWP(buffer, filename, mimeType) {
  const url = `${WP_SITE}/wp-json/wp/v2/media`;
  const form = new FormData();
  form.append('file', buffer, { filename, contentType: mimeType });
  form.append('title', filename);

  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: wpAuthHeader() },
    body: form
  });

  if (!res.ok) {
    const txt = await res.text();
    const err = new Error(`WP media upload failed: ${res.status} ${res.statusText}`);
    err.details = txt;
    throw err;
  }
  return await res.json();
}

app.post('/api/save-verification', upload.fields([
  { name: 'selfie', maxCount: 1 },
  { name: 'licenceFront', maxCount: 1 },
  { name: 'licenceBack', maxCount: 1 }
]), async (req, res) => {
  try {
    const { nin = '', email = '', adminRef = '' } = req.body;
    let extracted_licence_info = null;
    let dvla = null;

    try { extracted_licence_info = req.body.extracted_licence_info ? JSON.parse(req.body.extracted_licence_info) : null; } catch(e){ extracted_licence_info = null; }
    try { dvla = req.body.dvla ? JSON.parse(req.body.dvla) : null; } catch(e){ dvla = null; }

    const files = req.files || {};

    async function handleFileUpload(fileObj, defaultName) {
      if (!fileObj || !fileObj[0]) return null;
      const f = fileObj[0];
      const filename = f.originalname || defaultName;
      const mimeType = f.mimetype || 'image/jpeg';
      return await uploadMediaToWP(f.buffer, filename, mimeType);
    }

    const selfieMedia = await handleFileUpload(files.selfie, 'selfie.jpg');
    const frontMedia = await handleFileUpload(files.licenceFront, 'front.jpg');
    const backMedia = await handleFileUpload(files.licenceBack, 'back.jpg');

    const acfData = {
      full_name: extracted_licence_info?.name || '',
      email: email || '',
      admin_ref: adminRef || '',
      dob: extracted_licence_info?.dob || '',
      licence_number: extracted_licence_info?.licenceNumber || '',
      issue_date: extracted_licence_info?.issuedDate || '',
      expiry_date: extracted_licence_info?.expiryDate || '',
      address: extracted_licence_info?.address || '',
      licence_type: extracted_licence_info?.licenceType || '',
      nin: nin || '',
      dvla_valid: dvla?.success || false,
      penalty_info: dvla?.penalties_and_disqualifications || ''
    };

    if (selfieMedia) acfData.selfie_image = selfieMedia.id || selfieMedia.source_url || '';
    if (frontMedia) acfData.licence_front_image = frontMedia.id || frontMedia.source_url || '';
    if (backMedia) acfData.licence_back_image = backMedia.id || backMedia.source_url || '';

    const postPayload = {
      title: `Verification - ${acfData.full_name || 'Unknown'} - ${acfData.licence_number || ''}`,
      status: 'publish',
      content: `Verification record for ${acfData.full_name || 'Unknown'}`,
      acf: acfData
    };

    const postRes = await fetch(`${WP_SITE}/wp-json/wp/v2/verification`, {
      method: 'POST',
      headers: {
        Authorization: wpAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(postPayload)
    });

    if (!postRes.ok) {
      const txt = await postRes.text();
      throw Object.assign(new Error(`WP post creation failed: ${postRes.status}`), { details: txt });
    }

    const createdPost = await postRes.json();

    res.json({
      success: true,
      message: 'Saved to WordPress successfully',
      post: createdPost,
      uploaded_media: { selfie: selfieMedia || null, licenceFront: frontMedia || null, licenceBack: backMedia || null }
    });
  } catch (error) {
    console.error('/api/save-verification error:', error);
    res.status(500).json({ success: false, error: error.message, details: error.details || null });
  }
});

app.get('/health', (req, res) => res.send('OK'));

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));