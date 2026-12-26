import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import fs from 'fs';

const { Schema, model } = mongoose;
const ref = (r) => ({ type: Schema.Types.ObjectId, ref: r });
const opt = { timestamps: true };
const User = model('User', new Schema({
  name: { type: String, required: true }, email: { type: String, required: true, unique: true, lowercase: true },
  password: { type: String, required: true }, role: { type: String, enum: ['restaurant', 'ngo', 'admin'] },
  phone: String, address: String, city: String, latitude: Number, longitude: Number,
  isVerified: { type: Boolean, default: false }, isBlocked: { type: Boolean, default: false }
}, opt));
const Food = model('FoodPost', new Schema({
  restaurant: ref('User'), title: { type: String, required: true }, foodType: String, quantity: String,
  cookedTime: Date, expiryTime: { type: Date, required: true }, pickupTime: Date,
  address: String, city: String, latitude: Number, longitude: Number, images: [String], videos: [String],
  status: { type: String, default: 'available', enum: ['available', 'claimed', 'picked', 'completed', 'expired'] }
}, opt));
const Claim = model('Claim', new Schema({
  food: ref('FoodPost'), ngo: ref('User'), restaurant: ref('User'), message: String,
  status: { type: String, default: 'pending', enum: ['pending', 'accepted', 'rejected', 'picked', 'completed'] }
}, opt));
const Note = model('Notification', new Schema({ recipient: ref('User'), message: String, isRead: { type: Boolean, default: false } }, opt));

const app = express();
app.use(cors(), express.json());
fs.mkdirSync('uploads', { recursive: true });
app.use('/uploads', express.static('uploads'));
const types = { 'image/jpeg': 'jpg', 'image/png': 'png', 'video/mp4': 'mp4' };
const upload = multer({
  storage: multer.diskStorage({ destination: 'uploads', filename: (q, f, cb) => cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}.${types[f.mimetype]}`) }),
  fileFilter: (q, f, cb) => cb(null, f.mimetype in types), limits: { fileSize: 20e6, files: 6 }
});
const fail = (res, code, message) => res.status(code).json({ message });
const auth = (...roles) => async (req, res, next) => {
  try {
    const { id } = jwt.verify(req.headers.authorization?.split(' ')[1], process.env.JWT_SECRET);
    req.user = await User.findById(id).select('-password');
  } catch { return fail(res, 401, 'Please log in'); }
  if (!req.user || req.user.isBlocked || (roles.length && !roles.includes(req.user.role))) return fail(res, 403, 'Access denied');
  next();
};
const session = (u) => ({ token: jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1d' }), user: { id: u._id, name: u.name, role: u.role, isVerified: u.isVerified } });
const notify = (recipient, message) => Note.create({ recipient, message });

app.post('/api/register', async (req, res) => {
  const { name, email, password, role, phone, address, city, latitude, longitude } = req.body;
  if (!['restaurant', 'ngo'].includes(role)) return fail(res, 400, 'Invalid role');
  if (!password || password.length < 8) return fail(res, 400, 'Password needs at least 8 characters');
  if (await User.findOne({ email: String(email).toLowerCase() })) return fail(res, 400, 'Email already registered');
  const u = await User.create({ name, email, role, phone, address, city, latitude: latitude || undefined, longitude: longitude || undefined, password: await bcrypt.hash(password, 10) });
  res.status(201).json(session(u));
});
app.post('/api/login', async (req, res) => {
  const u = await User.findOne({ email: String(req.body.email).toLowerCase() });
  if (!u || !(await bcrypt.compare(String(req.body.password), u.password))) return fail(res, 401, 'Wrong email or password');
  if (u.isBlocked) return fail(res, 403, 'Account blocked');
  res.json(session(u));
});
app.get('/api/me', auth(), (req, res) => res.json(req.user));

app.post('/api/food', auth('restaurant'), upload.fields([{ name: 'images', maxCount: 4 }, { name: 'videos', maxCount: 2 }]), async (req, res) => {
  const { title, foodType, quantity, cookedTime, expiryTime, pickupTime, address, city, latitude, longitude } = req.body;
  if (!(new Date(expiryTime) > new Date())) return fail(res, 400, 'Expiry time must be in the future');
  const paths = (k) => (req.files?.[k] || []).map((f) => '/uploads/' + f.filename);
  res.status(201).json(await Food.create({ restaurant: req.user._id, title, foodType, quantity, cookedTime, expiryTime, pickupTime: pickupTime || undefined, address, city, latitude: latitude || undefined, longitude: longitude || undefined, images: paths('images'), videos: paths('videos') }));
});
app.get('/api/food', auth(), async (req, res) => {
  await Food.updateMany({ status: 'available', expiryTime: { $lte: new Date() } }, { status: 'expired' });
  const q = req.user.role === 'restaurant' ? { restaurant: req.user._id } : req.user.role === 'ngo' ? { status: 'available' } : {};
  if (req.query.city) q.city = new RegExp(String(req.query.city).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  res.json(await Food.find(q).populate('restaurant', 'name phone').sort('-createdAt'));
});

app.post('/api/food/:id/claim', auth('ngo'), async (req, res) => {
  if (!req.user.isVerified) return fail(res, 403, 'Admin verification is required');
  const food = await Food.findOne({ _id: req.params.id, status: 'available', expiryTime: { $gt: new Date() } });
  if (!food) return fail(res, 400, 'Food is no longer available');
  if (await Claim.findOne({ food: food._id, ngo: req.user._id })) return fail(res, 400, 'Already requested');
  await Claim.create({ food: food._id, ngo: req.user._id, restaurant: food.restaurant, message: req.body.message });
  await notify(food.restaurant, `${req.user.name} requested ${food.title}`);
  res.status(201).json({ ok: true });
});
app.get('/api/claims', auth(), async (req, res) => {
  const q = req.user.role === 'admin' ? {} : { [req.user.role]: req.user._id };
  res.json(await Claim.find(q).populate('food', 'title quantity').populate('ngo restaurant', 'name phone').sort('-createdAt'));
});
// restaurant: pending -> accepted/rejected; NGO: accepted -> picked -> completed
app.patch('/api/claims/:id', auth('restaurant', 'ngo'), async (req, res) => {
  const { status } = req.body;
  const c = await Claim.findOne({ _id: req.params.id, [req.user.role]: req.user._id });
  const next = { restaurant: { pending: ['accepted', 'rejected'] }, ngo: { accepted: ['picked'], picked: ['completed'] } };
  if (!c || !next[req.user.role][c.status]?.includes(status)) return fail(res, 400, 'Action not allowed');
  if (status === 'accepted') {
    const food = await Food.findOneAndUpdate({ _id: c.food, status: 'available', expiryTime: { $gt: new Date() } }, { status: 'claimed' });
    if (!food) return fail(res, 400, 'Food is no longer available');
    await Claim.updateMany({ food: c.food, _id: { $ne: c._id }, status: 'pending' }, { status: 'rejected' });
  }
  if (['picked', 'completed'].includes(status)) await Food.findByIdAndUpdate(c.food, { status });
  c.status = status; await c.save();
  await notify(req.user.role === 'ngo' ? c.restaurant : c.ngo, `Claim ${status}`);
  res.json(c);
});
app.get('/api/notifications', auth(), async (req, res) => res.json(await Note.find({ recipient: req.user._id }).sort('-createdAt').limit(5)));

app.get('/api/users', auth('admin'), async (req, res) => res.json(await User.find().select('-password')));
app.patch('/api/users/:id', auth('admin'), async (req, res) => {
  const { isVerified, isBlocked } = req.body;
  res.json(await User.findOneAndUpdate({ _id: req.params.id, role: { $ne: 'admin' } }, { isVerified, isBlocked }, { new: true }).select('-password'));
});
app.delete('/api/users/:id', auth('admin'), async (req, res) => { await User.deleteOne({ _id: req.params.id, role: { $ne: 'admin' } }); res.json({ ok: true }); });
app.use((err, req, res, next) => fail(res, 400, err.message));

await mongoose.connect(process.env.MONGO_URI);
const { ADMIN_EMAIL, ADMIN_PASSWORD: pw } = process.env;
const email = ADMIN_EMAIL?.trim().toLowerCase();
if (email && pw && !(await User.findOne({ email }))) await User.create({ name: 'Admin', email, role: 'admin', password: await bcrypt.hash(pw, 10), isVerified: true });
app.listen(5000, () => console.log('API on http://localhost:5000'));
