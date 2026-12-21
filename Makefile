PYTHON ?= $(shell if [ -x .venv/bin/python ]; then echo .venv/bin/python; else echo python3; fi)
export PYTHONPATH := backend

.PHONY: setup test dev-api dev-ui build seed cli-demo

setup:
	python3 -m venv .venv
	.venv/bin/pip install -e "backend[dev]"
	cd frontend && npm install

test:
	cd backend && ../$(PYTHON) -m pytest -q

build:
	cd frontend && npm run build

dev-api:
	$(PYTHON) -m uvicorn gate.api:app --reload --host 127.0.0.1 --port 8000

dev-ui:
	cd frontend && npm run dev

seed:
	curl -s -X POST http://127.0.0.1:8000/api/demo/seed

cli-demo:
	-$(PYTHON) -m gate review R1
	-$(PYTHON) -m gate review R2
	-$(PYTHON) -m gate review R2 --records data/verification_record_R2.json
	-$(PYTHON) -m gate review R3 --records data/verification_record_R2.json data/verification_record_R3.json
	-$(PYTHON) -m gate compare R1 R2 R3
