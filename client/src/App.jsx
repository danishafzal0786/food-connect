import { useEffect, useState } from 'react';

async function api(path, method = 'GET', body) {
  const form = body instanceof FormData;
  const res = await fetch('/api' + path, {
    method, body: form ? body : body && JSON.stringify(body),
    headers: { Authorization: 'Bearer ' + localStorage.getItem('token'), ...(!form && { 'Content-Type': 'application/json' }) }
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message);
  return data;
}
const Field = ({ name, type = 'text', label, required = true, ...p }) => (
  <label>{label}<input name={name} type={type} required={required} {...p} /></label>
);

function Auth({ onLogin }) {
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    try {
      const d = await api(signup ? '/register' : '/login', 'POST', Object.fromEntries(new FormData(e.target)));
      localStorage.setItem('token', d.token); onLogin(d.user);
    } catch (x) { setError(x.message); }
  }
  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>Food Connect</h1>
      {signup && <><Field name="name" label="Name" />
        <label>Role<select name="role"><option value="restaurant">Restaurant</option><option value="ngo">NGO</option></select></label>
        <Field name="phone" label="Phone" /><Field name="city" label="City" /><Field name="address" label="Address" />
        <Field name="latitude" label="Latitude" type="number" step="any" required={false} />
        <Field name="longitude" label="Longitude" type="number" step="any" required={false} /></>}
      <Field name="email" label="Email" type="email" /><Field name="password" label="Password" type="password" />
      <p role="alert">{error}</p>
      <button>{signup ? 'Create account' : 'Sign in'}</button>
      <button type="button" className="link" onClick={() => setSignup(!signup)}>{signup ? 'I have an account' : 'Create an account'}</button>
    </form>
  );
}

function Dashboard({ user }) {
  const [food, setFood] = useState([]), [claims, setClaims] = useState([]), [users, setUsers] = useState([]), [notes, setNotes] = useState([]);
  const [city, setCity] = useState(''), [error, setError] = useState('');
  const role = user.role;
  async function load() {
    try {
      setFood(await api('/food?city=' + encodeURIComponent(city)));
      setClaims(await api('/claims'));
      setNotes(await api('/notifications'));
      if (role === 'admin') setUsers(await api('/users'));
    } catch (x) { setError(x.message); }
  }
  useEffect(() => { load(); }, []);
  async function act(path, method, body) {
    try { setError(''); await api(path, method, body); await load(); return true; }
    catch (x) { setError(x.message); return false; }
  }
  async function addFood(e) {
    e.preventDefault(); const form = e.target;
    const data = new FormData(form);
    for (const k of ['cookedTime', 'expiryTime', 'pickupTime']) if (data.get(k)) data.set(k, new Date(data.get(k)).toISOString());
    if (await act('/food', 'POST', data)) form.reset();
  }
  const count = (s) => food.filter((f) => f.status === s).length;
  const btn = (text, path, method, body) => <button onClick={() => act(path, method, body)}>{text}</button>;
  return <>
    <p role="alert">{error}</p>
    {role === 'ngo' && !user.isVerified && <p className="card">Admin verification is required before claiming food.</p>}
    <p>Available {count('available')}, claimed {count('claimed')}, completed {count('completed')}, pending claims {claims.filter((c) => c.status === 'pending').length}</p>
    {notes.length > 0 && <ul>{notes.map((n) => <li key={n._id}>{n.message}</li>)}</ul>}
    {role === 'restaurant' && <form className="card" onSubmit={addFood}>
      <h2>Add leftover food</h2>
      <Field name="title" label="Food items" />
      <label>Food type<select name="foodType"><option>Veg</option><option>Non-veg</option></select></label>
      <Field name="quantity" label="Quantity" />
      <Field name="cookedTime" label="Cooked time" type="datetime-local" />
      <Field name="expiryTime" label="Expiry time" type="datetime-local" />
      <Field name="pickupTime" label="Pickup time" type="datetime-local" />
      <Field name="city" label="City" /><Field name="address" label="Pickup address" />
      <Field name="images" label="Images (JPG/PNG)" type="file" accept="image/jpeg,image/png" multiple required={false} />
      <Field name="videos" label="Videos (MP4)" type="file" accept="video/mp4" multiple required={false} />
      <button>Save food post</button>
    </form>}
    {role === 'ngo' && <div><Field name="filter" label="City" value={city} onChange={(e) => setCity(e.target.value)} required={false} /><button onClick={load}>Filter</button></div>}
    <h2>Food posts</h2>
    {!food.length && <p>No food posts yet.</p>}
    {food.map((f) => <div className="card" key={f._id}>
      <h3>{f.title} ({f.status})</h3>
      <p>{f.foodType}, {f.quantity}. {f.restaurant?.name}, {f.address}, {f.city}</p>
      <p>Expires {new Date(f.expiryTime).toLocaleString()}</p>
      {f.images.map((s) => <img key={s} src={s} alt={f.title} />)}
      {f.videos.map((s) => <video key={s} src={s} controls />)}
      {role === 'ngo' && user.isVerified && btn('Request food', `/food/${f._id}/claim`, 'POST', {})}
    </div>)}
    <h2>Claims</h2>
    {!claims.length && <p>No claims yet.</p>}
    {claims.map((c) => <div className="card" key={c._id}>
      <p>{c.food?.title}: {c.ngo?.name} from {c.restaurant?.name} ({c.status})</p>
      {role === 'restaurant' && c.status === 'pending' && <>{btn('Accept', `/claims/${c._id}`, 'PATCH', { status: 'accepted' })}{btn('Reject', `/claims/${c._id}`, 'PATCH', { status: 'rejected' })}</>}
      {role === 'ngo' && c.status === 'accepted' && btn('Mark picked up', `/claims/${c._id}`, 'PATCH', { status: 'picked' })}
      {role === 'ngo' && c.status === 'picked' && btn('Mark completed', `/claims/${c._id}`, 'PATCH', { status: 'completed' })}
    </div>)}
    {role === 'admin' && <><h2>Users</h2>{users.map((u) => <div className="card" key={u._id}>
      <p>{u.name}, {u.role}, {u.email}{u.isBlocked && ' (blocked)'}</p>
      {u.role === 'ngo' && !u.isVerified && btn('Verify', `/users/${u._id}`, 'PATCH', { isVerified: true })}
      {u.role !== 'admin' && <>{btn(u.isBlocked ? 'Unblock' : 'Block', `/users/${u._id}`, 'PATCH', { isBlocked: !u.isBlocked })}
        <button onClick={() => window.confirm('Delete this user?') && act(`/users/${u._id}`, 'DELETE')}>Delete</button></>}
    </div>)}</>}
  </>;
}

export default function App() {
  const [user, setUser] = useState(null);
  useEffect(() => { if (localStorage.getItem('token')) api('/me').then(setUser).catch(() => localStorage.clear()); }, []);
  const logout = () => { localStorage.clear(); setUser(null); };
  return <main>{user ? <><header><h1>Food Connect</h1><span>{user.name} <button onClick={logout}>Log out</button></span></header><Dashboard user={user} /></> : <Auth onLogin={setUser} />}</main>;
}
