"""
Yield AI - Flask Backend (Exact Requirements)
Input: Soil (N, P, K, pH) only
Auto-detects: Location → Weather (current + forecast) → Predicts Crop + Yield + Harvest Time
Algorithm: Hybrid Voting Ensemble (Random Forest + XGBoost + CNN)
"""

from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
import pickle
import numpy as np
import pandas as pd
import requests
from datetime import datetime, timedelta
import tensorflow as tf
from tensorflow import keras
import warnings
from soil_report_parser import parse_soil_report
warnings.filterwarnings('ignore')

app = Flask(__name__, static_folder='static', static_url_path='')
CORS(app)

WEATHER_API_KEY = "585c16e678fc74a01145af155437ec10"
WEATHER_API_URL = "http://api.openweathermap.org/data/2.5/weather"
FORECAST_API_URL = "http://api.openweathermap.org/data/2.5/forecast"

print("="*60)
print("🌾 LOADING MODELS")
print("="*60)

try:
    with open('models/random_forest_model.pkl', 'rb') as f:
        rf_model = pickle.load(f)
    print("✅ Random Forest")
except Exception as e:
    print(f"❌ RF: {e}")
    rf_model = None

try:
    with open('models/xgboost_model.pkl', 'rb') as f:
        xgb_model = pickle.load(f)
    print("✅ XGBoost")
except Exception as e:
    print(f"❌ XGB: {e}")
    xgb_model = None

try:
    cnn_model = keras.models.load_model('models/cnn_model.h5')
    print("✅ CNN")
except:
    try:
        cnn_model = keras.models.load_model('models/crop_cnn_model.h5')
        print("✅ CNN")
    except Exception as e:
        print(f"❌ CNN: {e}")
        cnn_model = None

try:
    with open('models/scaler.pkl', 'rb') as f:
        scaler = pickle.load(f)
    print("✅ Scaler")
except Exception as e:
    print(f"❌ Scaler: {e}")
    scaler = None

try:
    with open('models/label_encoder.pkl', 'rb') as f:
        label_encoder = pickle.load(f)
    print("✅ Label Encoder")
except Exception as e:
    print(f"❌ Label Encoder: {e}")
    label_encoder = None

WEIGHTS = {'rf': 0.35, 'xgb': 0.35, 'cnn': 0.30}

CROP_INFO = {
    'rice': {'season': 'Kharif', 'duration_days': 120, 'yield_per_hectare': 45},
    'maize': {'season': 'Kharif/Rabi', 'duration_days': 90, 'yield_per_hectare': 35},
    'chickpea': {'season': 'Rabi', 'duration_days': 100, 'yield_per_hectare': 25},
    'kidneybeans': {'season': 'Rabi', 'duration_days': 90, 'yield_per_hectare': 20},
    'pigeonpeas': {'season': 'Kharif', 'duration_days': 150, 'yield_per_hectare': 18},
    'mothbeans': {'season': 'Kharif', 'duration_days': 75, 'yield_per_hectare': 12},
    'mungbean': {'season': 'Kharif', 'duration_days': 70, 'yield_per_hectare': 15},
    'blackgram': {'season': 'Kharif', 'duration_days': 80, 'yield_per_hectare': 14},
    'lentil': {'season': 'Rabi', 'duration_days': 110, 'yield_per_hectare': 22},
    'pomegranate': {'season': 'Year-round', 'duration_days': 180, 'yield_per_hectare': 50},
    'banana': {'season': 'Year-round', 'duration_days': 365, 'yield_per_hectare': 60},
    'mango': {'season': 'Year-round', 'duration_days': 120, 'yield_per_hectare': 40},
    'grapes': {'season': 'Year-round', 'duration_days': 150, 'yield_per_hectare': 35},
    'watermelon': {'season': 'Summer', 'duration_days': 90, 'yield_per_hectare': 45},
    'muskmelon': {'season': 'Summer', 'duration_days': 85, 'yield_per_hectare': 30},
    'apple': {'season': 'Year-round', 'duration_days': 180, 'yield_per_hectare': 40},
    'orange': {'season': 'Year-round', 'duration_days': 150, 'yield_per_hectare': 35},
    'papaya': {'season': 'Year-round', 'duration_days': 270, 'yield_per_hectare': 55},
    'coconut': {'season': 'Year-round', 'duration_days': 365, 'yield_per_hectare': 70},
    'cotton': {'season': 'Kharif', 'duration_days': 150, 'yield_per_hectare': 30},
    'jute': {'season': 'Kharif', 'duration_days': 120, 'yield_per_hectare': 25},
    'coffee': {'season': 'Year-round', 'duration_days': 180, 'yield_per_hectare': 12}
}

def auto_detect_location():
    try:
        response = requests.get('http://ip-api.com/json/', timeout=5)
        data = response.json()
        if data['status'] == 'success':
            return {'city': data.get('city', 'Unknown'), 'lat': data.get('lat', 28.6), 'lon': data.get('lon', 77.2), 'country': data.get('country', 'India')}
    except:
        pass
    return {'city': 'Delhi', 'lat': 28.6, 'lon': 77.2, 'country': 'India'}

def manual_location(city, state=None):
    return {'city': city, 'state': state, 'country': 'India'}

def get_weather_with_forecast(lat, lon):
    try:
        params = {'lat': lat, 'lon': lon, 'appid': WEATHER_API_KEY, 'units': 'metric'}
        current = requests.get(WEATHER_API_URL, params=params, timeout=10).json()
        forecast = requests.get(FORECAST_API_URL, params=params, timeout=10).json()
        
        temps = [current['main']['temp']]
        humidity_vals = [current['main']['humidity']]
        rainfall_vals = []
        
        for item in forecast['list'][:40]:
            temps.append(item['main']['temp'])
            humidity_vals.append(item['main']['humidity'])
            if 'rain' in item:
                rainfall_vals.append(item['rain'].get('3h', 0))
        
        return {
            'location': current['name'],
            'current': {'temp': round(current['main']['temp'], 2), 'humidity': current['main']['humidity'], 'condition': current['weather'][0]['description']},
            'forecast': {'avg_temp': round(np.mean(temps), 2), 'avg_humidity': round(np.mean(humidity_vals), 2), 'avg_rainfall': round(np.sum(rainfall_vals) / 5 if rainfall_vals else 100, 2)}
        }
    except:
        return None

def get_weather_with_forecast_by_city(city):
    try:
        query = f"{city},IN"
        params = {'q': query, 'appid': WEATHER_API_KEY, 'units': 'metric'}
        current = requests.get(WEATHER_API_URL, params=params, timeout=10).json()
        forecast = requests.get(FORECAST_API_URL, params=params, timeout=10).json()

        temps = [current['main']['temp']]
        humidity_vals = [current['main']['humidity']]
        rainfall_vals = []

        for item in forecast['list'][:40]:
            temps.append(item['main']['temp'])
            humidity_vals.append(item['main']['humidity'])
            if 'rain' in item:
                rainfall_vals.append(item['rain'].get('3h', 0))

        return {
            'location': current['name'],
            'current': {'temp': round(current['main']['temp'], 2), 'humidity': current['main']['humidity'], 'condition': current['weather'][0]['description']},
            'forecast': {'avg_temp': round(np.mean(temps), 2), 'avg_humidity': round(np.mean(humidity_vals), 2), 'avg_rainfall': round(np.sum(rainfall_vals) / 5 if rainfall_vals else 100, 2)}
        }
    except:
        return None

def hybrid_predict(features):
    if not all([rf_model, xgb_model, cnn_model, scaler]):
        raise Exception("Models not loaded")
    
    features_scaled = scaler.transform(features)
    rf_probs = rf_model.predict_proba(features_scaled)
    xgb_probs = xgb_model.predict_proba(features_scaled)
    cnn_probs = cnn_model.predict(features_scaled.reshape(-1, 7, 1), verbose=0)
    
    ensemble = WEIGHTS['rf'] * rf_probs + WEIGHTS['xgb'] * xgb_probs + WEIGHTS['cnn'] * cnn_probs
    pred = np.argmax(ensemble, axis=1)[0]
    conf = np.max(ensemble, axis=1)[0] * 100
    top_5 = [(label_encoder.inverse_transform([i])[0], round(ensemble[0][i] * 100, 2)) for i in np.argsort(ensemble[0])[-5:][::-1]]
    
    return {'prediction': pred, 'confidence': conf, 'top_5': top_5}

def calc_yield(crop, area, n, p, k, rain, temp, hum):
    base = CROP_INFO.get(crop.lower(), {}).get('yield_per_hectare', 30)
    nut = max(0.8, min(1.2, (n+p+k)/300))
    rf = 1.1 if 100<=rain<=150 else (1.0 if 50<=rain<=200 else 0.85)
    tf = 1.1 if 20<=temp<=30 else (1.0 if 15<=temp<=35 else 0.85)
    hf = 1.05 if 60<=hum<=80 else 0.95
    per_ha = base * nut * rf * tf * hf
    return {'yield_per_hectare': round(per_ha, 2), 'total_yield': round(per_ha * area, 2), 'unit': 'quintals'}

def calc_harvest(crop, plant_date=None):
    if not plant_date:
        plant_date = datetime.now().strftime('%Y-%m-%d')
    plant = datetime.strptime(plant_date, '%Y-%m-%d')
    dur = CROP_INFO.get(crop.lower(), {}).get('duration_days', 90)
    harv = plant + timedelta(days=dur)
    return {'planting_date': plant_date, 'harvest_date': harv.strftime('%Y-%m-%d'), 'days_remaining': max(0, (harv - datetime.now()).days), 'duration_days': dur}

@app.route('/')
def home():
    return send_from_directory('static', 'index.html')

@app.route('/<path:path>')
def static_files(path):
    return send_from_directory('static', path)

@app.route('/api/health', methods=['GET'])
def health():
    return jsonify({'status': 'healthy', 'models': {'rf': rf_model is not None, 'xgb': xgb_model is not None, 'cnn': cnn_model is not None}})

@app.route('/api/predict', methods=['POST'])
def predict():
    """
    Main API: Input soil params (N, P, K, pH) → Output Crop + Yield + Harvest
    Auto-detects location & weather forecast
    """
    try:
        data = request.get_json()
        n, p, k, ph = float(data.get('N', 0)), float(data.get('P', 0)), float(data.get('K', 0)), float(data.get('ph', 0))
        area = float(data.get('area', 1))
        plant_date = data.get('planting_date')
        location_mode = data.get('location_mode', 'auto')
        manual_city = data.get('city')
        manual_state = data.get('state')

        if location_mode == 'manual' and manual_city:
            location = manual_location(manual_city, manual_state)
            weather = get_weather_with_forecast_by_city(manual_city)
        else:
            location = auto_detect_location()
            weather = get_weather_with_forecast(location['lat'], location['lon'])
        
        if not weather:
            return jsonify({'error': 'Weather fetch failed'}), 500
        
        features = np.array([[n, p, k, weather['forecast']['avg_temp'], weather['forecast']['avg_humidity'], ph, weather['forecast']['avg_rainfall']]])
        pred = hybrid_predict(features)
        crop = label_encoder.inverse_transform([pred['prediction']])[0]
        crop_info = CROP_INFO.get(crop.lower(), {'season': 'Unknown', 'duration_days': 90, 'yield_per_hectare': 30})
        
        yield_pred = calc_yield(crop, area, n, p, k, weather['forecast']['avg_rainfall'], weather['forecast']['avg_temp'], weather['forecast']['avg_humidity'])
        harvest_pred = calc_harvest(crop, plant_date)
        
        return jsonify({
            'success': True,
            'location': {'city': location['city'], 'country': location['country'], 'state': location.get('state')},
            'weather': weather,
            'crop_recommendation': {
                'predicted_crop': crop,
                'confidence': round(pred['confidence'], 2),
                'top_5_crops': [{'crop': c, 'probability': p} for c, p in pred['top_5']],
                'season': crop_info['season'],
                'duration_days': crop_info['duration_days']
            },
            'yield_prediction': {'area_hectares': area, **yield_pred},
            'harvest_prediction': harvest_pred,
            'model_info': {'ensemble': 'RF + XGBoost + CNN', 'weights': WEIGHTS}
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 400


@app.route('/api/extract-soil-report', methods=['POST'])
def extract_soil_report():
    try:
        if 'report' not in request.files:
            return jsonify({'success': False, 'error': 'No PDF file was uploaded.'}), 400

        report_file = request.files['report']
        if not report_file.filename:
            return jsonify({'success': False, 'error': 'Please choose a PDF file.'}), 400

        if not report_file.filename.lower().endswith('.pdf'):
            return jsonify({'success': False, 'error': 'Only PDF files are supported.'}), 400

        values, error = parse_soil_report(report_file.read())
        if error:
            return jsonify({'success': False, 'error': error}), 400

        return jsonify({'success': True, 'values': values, 'message': 'Values auto-filled from uploaded report'})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 400

@app.errorhandler(404)
def not_found(e):
    return jsonify({'error': 'Not found'}), 404

if __name__ == '__main__':
    print("\n" + "="*60)
    print("🌾 YIELD AI - HYBRID ENSEMBLE")
    print("="*60)
    print(f"📦 RF({WEIGHTS['rf']}) + XGB({WEIGHTS['xgb']}) + CNN({WEIGHTS['cnn']})")
    print(f"🌐 http://localhost:5000")
    print(f"📡 POST /api/predict")
    print("="*60 + "\n")
    app.run(debug=True, host='0.0.0.0', port=5000)
