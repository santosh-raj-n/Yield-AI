const API_BASE_URL = 'http://localhost:5000';

const form = document.getElementById('prediction-form');
const resultsSection = document.getElementById('results');
const submitBtn = form.querySelector('button[type="submit"]');
const btnText = submitBtn.querySelector('.btn-text');
const btnLoader = submitBtn.querySelector('.btn-loader');
const soilReportInput = document.getElementById('soil-report');
const uploadFeedback = document.getElementById('upload-feedback');
const clearUploadBtn = document.getElementById('clear-uploaded-data');
const locationModeInputs = document.querySelectorAll('input[name="location_mode"]');
const manualLocationPanel = document.getElementById('manual-location-panel');
const citySearchInput = document.getElementById('city-search');
const citySuggestions = document.getElementById('city-suggestions');
const selectedCityDisplay = document.getElementById('selected-city-display');
const downloadReportBtn = document.getElementById('download-report-btn');
const pdfReportTemplate = document.getElementById('pdf-report-template');
const OPENWEATHER_API_KEY = 'API_KEY_HERE';

const soilFieldMap = {
    N: document.getElementById('nitrogen'),
    P: document.getElementById('phosphorus'),
    K: document.getElementById('potassium'),
    ph: document.getElementById('ph')
};

document.getElementById('planting-date').valueAsDate = new Date();
let selectedManualCity = null;
let citySearchDebounce = null;
let reportData = {};

Object.values(soilFieldMap).forEach((input) => {
    input.addEventListener('input', () => {
        if (input.dataset.autofilled === 'true') {
            input.dataset.autofilled = 'false';
            input.closest('.input-group')?.classList.remove('auto-filled');
        }
    });
});

soilReportInput.addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) {
        return;
    }

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        setUploadFeedback('Only PDF files are supported.', 'error');
        soilReportInput.value = '';
        return;
    }

    clearAutoFilledStyles();
    setUploadFeedback('Reading soil report...', 'info');

    const uploadFormData = new FormData();
    uploadFormData.append('report', file);

    try {
        const response = await fetch(`${API_BASE_URL}/api/extract-soil-report`, {
            method: 'POST',
            body: uploadFormData
        });

        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.error || 'Could not extract values from the uploaded report.');
        }

        applyExtractedValues(data.values || {});
        setUploadFeedback(data.message || 'Values auto-filled from uploaded report', 'success');
        clearUploadBtn.style.display = 'inline-flex';
    } catch (error) {
        console.error('Upload error:', error);
        clearUploadBtn.style.display = 'none';
        setUploadFeedback(error.message || 'Extraction failed. Please enter values manually.', 'error');
    }
});

clearUploadBtn.addEventListener('click', () => {
    Object.values(soilFieldMap).forEach((input) => {
        if (input.dataset.autofilled === 'true') {
            input.value = '';
            input.dataset.autofilled = 'false';
        }
    });

    clearAutoFilledStyles();
    soilReportInput.value = '';
    uploadFeedback.style.display = 'none';
    clearUploadBtn.style.display = 'none';
});

locationModeInputs.forEach((input) => {
    input.addEventListener('change', updateLocationModeUI);
});

citySearchInput.addEventListener('input', () => {
    selectedManualCity = null;
    updateSelectedCityDisplay();

    const query = citySearchInput.value.trim();
    clearTimeout(citySearchDebounce);

    if (query.length < 2) {
        renderCitySuggestions([]);
        return;
    }

    citySearchDebounce = setTimeout(() => {
        fetchCitySuggestions(query);
    }, 250);
});

citySearchInput.addEventListener('focus', () => {
    if (citySuggestions.children.length > 0) {
        citySuggestions.classList.add('visible');
    }
});

downloadReportBtn.addEventListener('click', downloadPDF);

form.addEventListener('submit', async (event) => {
    event.preventDefault();

    submitBtn.disabled = true;
    btnText.style.display = 'none';
    btnLoader.style.display = 'inline-flex';
    resultsSection.style.display = 'none';

    try {
        const selectedLocationMode = getSelectedLocationMode();
        if (selectedLocationMode === 'manual' && !selectedManualCity) {
            throw new Error('Please search and select an Indian city for manual location.');
        }

        const formData = {
            N: parseFloat(document.getElementById('nitrogen').value),
            P: parseFloat(document.getElementById('phosphorus').value),
            K: parseFloat(document.getElementById('potassium').value),
            ph: parseFloat(document.getElementById('ph').value),
            area: parseFloat(document.getElementById('area').value) || 1,
            planting_date: document.getElementById('planting-date').value || new Date().toISOString().split('T')[0],
            location_mode: selectedLocationMode,
            state: null,
            city: selectedLocationMode === 'manual' ? selectedManualCity.city : null
        };

        const response = await fetch(`${API_BASE_URL}/api/predict`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(formData)
        });

        const data = await response.json();
        if (data.success) {
            displayResults(data);
            resultsSection.style.display = 'block';
            resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
            showError(data.error || 'Prediction failed. Please try again.');
        }
    } catch (error) {
        console.error('Error:', error);
        showError(error.message || 'Failed to connect to the server. Please ensure the backend is running.');
    } finally {
        submitBtn.disabled = false;
        btnText.style.display = 'inline';
        btnLoader.style.display = 'none';
    }
});

function displayResults(data) {
    updateReportSoilValues();

    if (data.location) {
        document.getElementById('location-text').textContent = `${data.location.city}, ${data.location.country}`;
    }

    if (data.weather) {
        const current = data.weather.current;
        document.getElementById('current-weather').textContent = `${current.temp}\u00B0C, ${current.humidity}% humidity, ${current.condition}`;

        const forecast = data.weather.forecast;
        document.getElementById('forecast-weather').textContent = `${forecast.avg_temp.toFixed(1)}\u00B0C, ${forecast.avg_humidity.toFixed(1)}% humidity, ${forecast.avg_rainfall.toFixed(1)}mm rainfall`;
    }

    const crop = data.crop_recommendation;
    document.getElementById('predicted-crop').textContent = crop.predicted_crop.charAt(0).toUpperCase() + crop.predicted_crop.slice(1);
    document.getElementById('confidence').textContent = crop.confidence.toFixed(2);
    document.getElementById('season').textContent = crop.season || 'N/A';
    document.getElementById('duration').textContent = crop.duration_days || 'N/A';

    const topCropsList = document.getElementById('top-crops-list');
    topCropsList.innerHTML = '';
    crop.top_5_crops.forEach((item, index) => {
        const cropItem = document.createElement('div');
        cropItem.className = 'crop-item';
        cropItem.innerHTML = `
            <span class="rank">#${index + 1}</span>
            <span class="crop-name">${item.crop.charAt(0).toUpperCase() + item.crop.slice(1)}</span>
            <span class="probability">${item.probability.toFixed(2)}%</span>
            <div class="probability-bar">
                <div class="probability-fill" style="width: ${item.probability}%"></div>
            </div>
        `;
        topCropsList.appendChild(cropItem);
    });

    const yieldData = data.yield_prediction;
    document.getElementById('yield-per-ha').textContent = yieldData.yield_per_hectare.toFixed(2);
    document.getElementById('total-yield').textContent = yieldData.total_yield.toFixed(2);
    document.getElementById('area-display').textContent = yieldData.area_hectares.toFixed(2);

    const harvest = data.harvest_prediction;
    document.getElementById('planting-date-display').textContent = formatDate(harvest.planting_date);
    document.getElementById('harvest-date').textContent = formatDate(harvest.harvest_date);
    document.getElementById('days-remaining').textContent = harvest.days_remaining;

    reportData = {
        N: document.getElementById('nitrogen').value || '-',
        P: document.getElementById('phosphorus').value || '-',
        K: document.getElementById('potassium').value || '-',
        ph: document.getElementById('ph').value || '-',
        crop: crop.predicted_crop.charAt(0).toUpperCase() + crop.predicted_crop.slice(1),
        confidence: crop.confidence.toFixed(2),
        season: crop.season || 'N/A',
        duration: crop.duration_days || 'N/A',
        plantingDate: harvest.planting_date || '-',
        harvestDate: harvest.harvest_date || '-',
        topCrops: crop.top_5_crops.map((item) => ({
            name: item.crop.charAt(0).toUpperCase() + item.crop.slice(1),
            score: item.probability.toFixed(2)
        })),
        city: selectedManualCity?.city || data.location?.city || null
    };

    console.log('Report Data:', reportData);
}

function formatDate(dateString) {
    const date = new Date(dateString);
    const options = { year: 'numeric', month: 'long', day: 'numeric' };
    return date.toLocaleDateString('en-US', options);
}

function showError(message) {
    let errorAlert = document.getElementById('error-alert');
    if (!errorAlert) {
        errorAlert = document.createElement('div');
        errorAlert.id = 'error-alert';
        errorAlert.className = 'alert alert-error';
        form.parentNode.insertBefore(errorAlert, form);
    }

    errorAlert.innerHTML = `
        <strong>Error:</strong> ${message}
        <button class="close-btn" onclick="this.parentElement.remove()">&times;</button>
    `;
    errorAlert.style.display = 'block';

    setTimeout(() => {
        if (errorAlert) {
            errorAlert.remove();
        }
    }, 5000);
}

function applyExtractedValues(values) {
    Object.entries(values).forEach(([fieldKey, fieldValue]) => {
        const input = soilFieldMap[fieldKey];
        if (!input || fieldValue === null || Number.isNaN(Number(fieldValue))) {
            return;
        }

        input.value = fieldValue;
        input.dataset.autofilled = 'true';
        input.closest('.input-group')?.classList.add('auto-filled');
    });
}

function clearAutoFilledStyles() {
    document.querySelectorAll('.input-group.auto-filled').forEach((group) => {
        group.classList.remove('auto-filled');
    });
}

function setUploadFeedback(message, type) {
    uploadFeedback.textContent = message;
    uploadFeedback.className = `upload-feedback ${type}`;
    uploadFeedback.style.display = 'block';
}

function getSelectedLocationMode() {
    const checkedInput = document.querySelector('input[name="location_mode"]:checked');
    return checkedInput ? checkedInput.value : 'auto';
}

function updateLocationModeUI() {
    const selectedMode = getSelectedLocationMode();
    manualLocationPanel.classList.toggle('visible', selectedMode === 'manual');

    locationModeInputs.forEach((input) => {
        input.closest('.location-mode-option')?.classList.toggle('active', input.checked);
    });

    if (selectedMode !== 'manual') {
        renderCitySuggestions([]);
    }
}

async function fetchCitySuggestions(query) {
    try {
        const response = await fetch(`https://api.openweathermap.org/geo/1.0/direct?q=${encodeURIComponent(query)},IN&limit=5&appid=${OPENWEATHER_API_KEY}`);
        const data = await response.json();
        const suggestions = (Array.isArray(data) ? data : []).filter((item) => item.country === 'IN');
        renderCitySuggestions(suggestions);
    } catch (error) {
        console.error('City search failed:', error);
        renderCitySuggestions([]);
    }
}

function renderCitySuggestions(suggestions) {
    citySuggestions.innerHTML = '';

    if (!suggestions.length) {
        citySuggestions.classList.remove('visible');
        return;
    }

    suggestions.forEach((item) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'city-suggestion-item';
        option.textContent = item.state ? `${item.name}, ${item.state}` : item.name;
        option.addEventListener('click', () => selectManualCity(item));
        citySuggestions.appendChild(option);
    });

    citySuggestions.classList.add('visible');
}

function selectManualCity(cityData) {
    selectedManualCity = {
        city: cityData.name,
        state: cityData.state || null
    };
    citySearchInput.value = cityData.state ? `${cityData.name}, ${cityData.state}` : cityData.name;
    renderCitySuggestions([]);
    updateSelectedCityDisplay();
}

function updateSelectedCityDisplay() {
    if (!selectedManualCity) {
        selectedCityDisplay.style.display = 'none';
        selectedCityDisplay.textContent = '';
        return;
    }

    selectedCityDisplay.style.display = 'block';
    selectedCityDisplay.textContent = selectedManualCity.state
        ? `Selected city: ${selectedManualCity.city}, ${selectedManualCity.state}`
        : `Selected city: ${selectedManualCity.city}`;
}

function updateReportSoilValues() {
    const nitrogen = document.getElementById('nitrogen').value || '-';
    const phosphorus = document.getElementById('phosphorus').value || '-';
    const potassium = document.getElementById('potassium').value || '-';
    const phValue = document.getElementById('ph').value || '-';

    document.getElementById('report-nitrogen').textContent = nitrogen;
    document.getElementById('report-phosphorus').textContent = phosphorus;
    document.getElementById('report-potassium').textContent = potassium;
    document.getElementById('report-ph').textContent = phValue;
}

function waitForNextPaint() {
    return new Promise((resolve) => {
        requestAnimationFrame(() => {
            setTimeout(resolve, 0);
        });
    });
}

function setPdfLoadingState(isLoading, originalLabel) {
    downloadReportBtn.disabled = isLoading;
    downloadReportBtn.innerHTML = isLoading
        ? '<span class="spinner"></span> Generating PDF...'
        : originalLabel;
}

function drawPdfPageBackground(doc, pageWidth, pageHeight) {
    doc.setFillColor(238, 245, 236);
    doc.rect(0, 0, pageWidth, pageHeight, 'F');
}

function ensurePdfSpace(doc, state, requiredHeight) {
    const pageHeight = doc.internal.pageSize.getHeight();
    if (state.y + requiredHeight <= pageHeight - state.margin) {
        return;
    }

    doc.addPage();
    drawPdfPageBackground(doc, doc.internal.pageSize.getWidth(), pageHeight);
    state.y = state.margin;
}

function drawCard(doc, x, y, width, height, fillColor = [255, 255, 255], borderColor = [223, 236, 226]) {
    doc.setDrawColor(...borderColor);
    doc.setFillColor(...fillColor);
    doc.roundedRect(x, y, width, height, 4, 4, 'FD');
}

function drawSectionTitle(doc, title, x, y) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(24, 65, 44);
    doc.text(title, x, y);
}

function drawHeaderSection(doc, state, pageWidth) {
    const x = state.margin;
    const width = pageWidth - state.margin * 2;
    const height = 28;

    drawCard(doc, x, state.y, width, height, [24, 89, 52], [24, 89, 52]);
    doc.setFillColor(103, 182, 127);
    doc.roundedRect(x, state.y + height - 5, width, 5, 0, 0, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(255, 255, 255);
    doc.text('Yield AI Report', pageWidth / 2, state.y + 11, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(230, 245, 234);
    doc.text('Hybrid Ensemble Crop Prediction System', pageWidth / 2, state.y + 18, { align: 'center' });

    state.y += height + 8;
}

function drawPredictionSection(doc, state, pageWidth) {
    const x = state.margin;
    const width = pageWidth - state.margin * 2;
    const height = 30;

    ensurePdfSpace(doc, state, height + 6);
    drawSectionTitle(doc, 'Prediction Result', x, state.y - 1);
    drawCard(doc, x, state.y + 2, width, height, [26, 90, 55], [26, 90, 55]);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(223, 243, 229);
    doc.text('RECOMMENDED CROP', x + 8, state.y + 11);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(255, 255, 255);
    doc.text(reportData.crop, x + 8, state.y + 20);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(255, 255, 255);
    doc.roundedRect(x + width - 40, state.y + 8, 30, 12, 6, 6, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(26, 90, 55);
    doc.text(`${reportData.confidence}%`, x + width - 25, state.y + 16, { align: 'center' });

    state.y += height + 12;
}

function drawSoilSection(doc, state, pageWidth) {
    const x = state.margin;
    const width = pageWidth - state.margin * 2;
    const height = 54;
    const innerGap = 4;
    const cardWidth = (width - innerGap) / 2;
    const cardHeight = 18;
    const soilItems = [
        ['Nitrogen (N)', reportData.N, 'kg/ha'],
        ['Phosphorus (P)', reportData.P, 'kg/ha'],
        ['Potassium (K)', reportData.K, 'kg/ha'],
        ['pH Level', reportData.ph, 'level']
    ];

    ensurePdfSpace(doc, state, height + 6);
    drawCard(doc, x, state.y, width, height);
    drawSectionTitle(doc, 'Soil Parameters', x + 8, state.y + 8);

    soilItems.forEach(([label, value, unit], index) => {
        const row = Math.floor(index / 2);
        const col = index % 2;
        const itemX = x + 8 + (cardWidth + innerGap) * col;
        const itemY = state.y + 12 + row * (cardHeight + 4);

        drawCard(doc, itemX, itemY, cardWidth - 8, cardHeight, [247, 251, 246], [226, 238, 229]);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(107, 132, 119);
        doc.text(label, itemX + 4, itemY + 6);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.setTextColor(23, 79, 49);
        doc.text(String(value), itemX + 4, itemY + 12);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(107, 132, 119);
        doc.text(unit, itemX + 4, itemY + 16);
    });

    state.y += height + 8;
}

function drawDetailsSection(doc, state, pageWidth, title, rows) {
    const x = state.margin;
    const width = pageWidth - state.margin * 2;
    const headerOffset = 12;
    const rowHeight = 11;
    const height = headerOffset + rows.length * rowHeight + 6;

    ensurePdfSpace(doc, state, height + 6);
    drawCard(doc, x, state.y, width, height);
    drawSectionTitle(doc, title, x + 8, state.y + 8);

    rows.forEach(([label, value], index) => {
        const rowY = state.y + 11 + index * rowHeight;
        drawCard(doc, x + 8, rowY, width - 16, 8, [247, 251, 246], [226, 238, 229]);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(107, 132, 119);
        doc.text(label, x + 12, rowY + 5.2);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(24, 49, 38);
        doc.text(String(value), x + width - 12, rowY + 5.2, { align: 'right' });
    });

    state.y += height + 8;
}

function drawTopCropsSection(doc, state, pageWidth) {
    const x = state.margin;
    const width = pageWidth - state.margin * 2;
    const rows = reportData.topCrops || [];
    const sectionTitleOffset = 12;
    const rowHeight = 14;
    const rowGap = 3;
    const height = sectionTitleOffset + rows.length * (rowHeight + rowGap) + 8;

    ensurePdfSpace(doc, state, height + 10);
    drawCard(doc, x, state.y, width, height);
    drawSectionTitle(doc, 'Top 5 Crops', x + 8, state.y + 8);

    rows.forEach((crop, index) => {
        const rowY = state.y + sectionTitleOffset + index * (rowHeight + rowGap);
        const rowX = x + 8;
        const rowWidth = width - 16;
        const rankX = rowX + 5;
        const nameX = rowX + 18;
        const percentX = rowX + rowWidth - 5;
        const barX = nameX;
        const barY = rowY + 8.5;
        const barWidth = rowWidth - 28;
        const barHeight = 3.2;
        const probability = Math.max(0, Math.min(100, Number(crop.score)));
        const fillWidth = (barWidth * probability) / 100;
        const barPalette = [
            [26, 90, 55],
            [35, 114, 69],
            [52, 139, 83],
            [76, 167, 102],
            [109, 191, 132]
        ];
        const barColor = barPalette[index] || barPalette[barPalette.length - 1];
        const rowFill = index === 0 ? [244, 251, 244] : [250, 253, 250];
        const rowBorder = index === 0 ? [205, 229, 211] : [232, 240, 233];

        drawCard(doc, rowX, rowY, rowWidth, rowHeight, rowFill, rowBorder);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(index === 0 ? 8.5 : 8);
        doc.setTextColor(index === 0 ? 23 : 36, index === 0 ? 79 : 49, index === 0 ? 49 : 38);
        doc.text(`#${index + 1}`, rankX, rowY + 5.4);
        doc.text(crop.name, nameX, rowY + 5.4);
        doc.text(`${crop.score}%`, percentX, rowY + 5.4, { align: 'right' });

        doc.setFillColor(230, 238, 230);
        doc.roundedRect(barX, barY, barWidth, barHeight, 1.5, 1.5, 'F');
        doc.setFillColor(...barColor);
        doc.roundedRect(barX, barY, Math.max(fillWidth, probability > 0 ? 2 : 0), barHeight, 1.5, 1.5, 'F');
    });

    state.y += height + 8;
}

function drawFooter(doc, state, pageWidth) {
    const footerY = doc.internal.pageSize.getHeight() - 12;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(103, 128, 114);
    doc.text('Generated by Yield AI System', pageWidth / 2, footerY - 4, { align: 'center' });
    doc.text('© 2026 Yield AI', pageWidth / 2, footerY, { align: 'center' });
}

async function downloadPDF() {
    if (!window.jspdf || !window.jspdf.jsPDF) {
        showError('PDF download is not available right now.');
        return;
    }

    if (!reportData || !reportData.crop) {
        alert('No data available for report');
        return;
    }

    console.log('Report Data:', reportData);

    const originalLabel = downloadReportBtn.innerHTML;
    setPdfLoadingState(true, originalLabel);

    try {
        await waitForNextPaint();

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({
            orientation: 'portrait',
            unit: 'mm',
            format: 'a4'
        });
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const state = {
            margin: 12,
            y: 12
        };

        pdfReportTemplate.innerHTML = '';
        drawPdfPageBackground(doc, pageWidth, pageHeight);
        drawHeaderSection(doc, state, pageWidth);
        await waitForNextPaint();

        drawPredictionSection(doc, state, pageWidth);
        drawSoilSection(doc, state, pageWidth);
        await waitForNextPaint();

        drawDetailsSection(doc, state, pageWidth, 'Location & Dates', [
            ['Location', reportData.city || 'Auto Detected'],
            ['Planting Date', reportData.plantingDate || '-'],
            ['Harvest Date', reportData.harvestDate || '-']
        ]);
        drawDetailsSection(doc, state, pageWidth, 'Crop Details', [
            ['Season', reportData.season],
            ['Duration', `${reportData.duration} days`]
        ]);
        await waitForNextPaint();

        drawTopCropsSection(doc, state, pageWidth);
        drawFooter(doc, state, pageWidth);

        doc.save('Yield_AI_Report.pdf');
    } catch (error) {
        console.error('PDF generation failed:', error);
        showError('Failed to generate PDF report.');
        alert('Failed to generate PDF. Please try again.');
    } finally {
        pdfReportTemplate.innerHTML = '';
        setPdfLoadingState(false, originalLabel);
    }
}

document.querySelectorAll('input[type="number"]').forEach((input) => {
    input.addEventListener('input', function() {
        const min = parseFloat(this.min);
        const max = parseFloat(this.max);
        const value = parseFloat(this.value);

        if (value < min) {
            this.value = min;
        } else if (value > max) {
            this.value = max;
        }
    });
});

window.addEventListener('load', async () => {
    updateLocationModeUI();

    try {
        const response = await fetch(`${API_BASE_URL}/api/health`);
        const data = await response.json();
        console.log('Backend Status:', data);
    } catch (error) {
        console.warn('Backend not accessible:', error);
        showError('Warning: Backend server is not running. Please start the Flask server.');
    }
});

document.addEventListener('click', (event) => {
    if (!manualLocationPanel.contains(event.target)) {
        citySuggestions.classList.remove('visible');
    }
});
